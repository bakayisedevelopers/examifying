import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, onIdTokenChanged } from 'firebase/auth';
import { auth, isFirebaseConfigured } from '../firebase/config';
import {
  getUserProfile,
  completeAccountSetup as saveAccountSetup,
  completeManagedStudentInvite as redeemStudentInvite,
  loginWithEmail,
  logout,
  beginBakayiseSignIn,
  consumeBakayiseCallback,
  getBakayiseIdentity,
  completeBakayiseSignup,
  signInWithGoogle,
  updateStudentOnboarding,
} from '../services/authService';
import { mockUsers } from '../data/mockData';
import { getCachedStudentSubscriptionState, loadStudentSubscriptionState, setStudentSubscriptionState } from '../services/studentSubscriptionStateStore';
import { reconcileProfileCompletion, updateProfileCompletionStatus } from '../services/profileOnboardingService';
import { queryClient } from '../lib/queryClient';
import {
  autoConnectBakayiseIdentity,
  centralAuth,
  subscribeToBakayiseAccountProfile,
} from '../services/bakayiseAccountService';

const AuthContext = createContext(null);

const mergeCentralAccountProfile = (profile, account) => {
  if (!profile || !account) return profile;
  const email = typeof account.email === 'string' && account.email ? account.email : profile.email;
  const displayName = typeof account.displayName === 'string' && account.displayName
    ? account.displayName : profile.displayName;
  const photoURL = typeof account.photoURL === 'string' && account.photoURL
    ? account.photoURL : profile.photoURL;
  return {
    ...profile,
    displayName,
    email,
    emailLowercase: email?.toLowerCase?.() || profile.emailLowercase,
    ...(photoURL ? { photoURL } : {}),
  };
};

export const AuthProvider = ({ children }) => {
  const [state, setState] = useState({
    user: null,
    profile: null,
    loading: true,
    error: null,
    bakayiseIdentity: null,
    centralUid: null,
    centralProfile: null,
  });
  const lastAuthUid = useRef(null);

  const resolveOnboardingProfile = async (profile) => {
    if (!profile) return null;
    try {
      const resolved = await reconcileProfileCompletion(profile);
      if (resolved.subscriptionState) setStudentSubscriptionState(profile.uid, resolved.subscriptionState);
      return resolved.profile;
    } catch (error) {
      const fallbackStatus = profile.role === 'student'
        ? 'unpaid_incomplete'
        : ['tutor', 'teacher'].includes(profile.role) ? 'incomplete' : profile.profileCompletionStatus;
      return {
        ...profile,
        ...(fallbackStatus ? { profileCompletionStatus: fallbackStatus } : {}),
        onboardingStatusCheckFailed: true,
        onboardingStatusCheckError: error?.message || 'We could not verify profile completion. Please retry.',
      };
    }
  };

  const refreshProfile = async (uid, userOverride = null) => {
    const profile = await getUserProfile(uid);
    let merged = profile;
    setState((current) => {
      merged = current.centralProfile && current.centralUid === current.bakayiseIdentity?.uid
        ? mergeCentralAccountProfile(profile, current.centralProfile) : profile;
      return { ...current, user: userOverride ?? current.user, profile: merged, loading: false, error: null };
    });
    return merged;
  };

  useEffect(() => {
    if (!centralAuth) return undefined;
    let unsubscribeProfile = () => {};
    const unsubscribeAuth = onAuthStateChanged(centralAuth, (centralUser) => {
      unsubscribeProfile();
      unsubscribeProfile = () => {};
      if (!centralUser) {
        setState((current) => ({ ...current, centralUid: null, centralProfile: null }));
        return;
      }
      setState((current) => ({ ...current, centralUid: centralUser.uid }));
      unsubscribeProfile = subscribeToBakayiseAccountProfile(centralUser.uid, (account) => {
        setState((current) => {
          const centralIdentityMatches = current.bakayiseIdentity?.uid === centralUser.uid;
          return {
            ...current,
            centralUid: centralUser.uid,
            centralProfile: account,
            ...(centralIdentityMatches && current.profile
              ? { profile: mergeCentralAccountProfile(current.profile, account) }
              : {}),
          };
        });
      }, () => {});
    });
    return () => {
      unsubscribeAuth();
      unsubscribeProfile();
    };
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setState({ user: null, profile: null, loading: false, error: null, bakayiseIdentity: null, centralUid: null, centralProfile: null });
      return undefined;
    }

    const unsubscribe = onIdTokenChanged(auth, async (firebaseUser) => {
      const nextUid = firebaseUser?.uid ?? null;
      if (lastAuthUid.current !== nextUid) queryClient.clear();
      lastAuthUid.current = nextUid;

      if (!firebaseUser) {
        setState((current) => ({ ...current, user: null, profile: null, bakayiseIdentity: null, loading: false, error: null }));
        return;
      }

      try {
        const activeUser = auth.currentUser?.uid === firebaseUser.uid ? auth.currentUser : firebaseUser;
        let [profile, bakayiseIdentity] = await Promise.all([
          getUserProfile(activeUser.uid),
          getBakayiseIdentity(activeUser).catch(() => null),
        ]);
        // A broker may mint a temporary same-UID session while a new user
        // completes product onboarding. Do not write the product mapping
        // until that product profile exists. Legacy profiles are already
        // present, so their same-UID recovery can still connect here.
        if (profile) {
          const connection = await autoConnectBakayiseIdentity({ user: activeUser });
          if (connection?.connected && auth.currentUser?.uid === activeUser.uid) {
            const refreshedUser = auth.currentUser;
            [profile, bakayiseIdentity] = await Promise.all([
              getUserProfile(activeUser.uid),
              getBakayiseIdentity(refreshedUser).catch(() => null),
            ]);
          }
        }
        const resolvedProfile = await resolveOnboardingProfile(profile);
        if (auth.currentUser?.uid !== activeUser.uid) return;
        setState((current) => {
          if (!resolvedProfile && current.user?.uid === activeUser.uid && current.profile?.uid === activeUser.uid) {
            return { ...current, user: activeUser, bakayiseIdentity, loading: false, error: null };
          }
          const centralProfile = current.centralUid === bakayiseIdentity?.uid ? current.centralProfile : null;
          return {
            ...current,
            user: activeUser,
            profile: centralProfile ? mergeCentralAccountProfile(resolvedProfile, centralProfile) : resolvedProfile,
            bakayiseIdentity,
            loading: false,
            error: null,
          };
        });
        if (resolvedProfile?.role === 'student' && !getCachedStudentSubscriptionState(resolvedProfile.uid)) {
          void loadStudentSubscriptionState(resolvedProfile, { maxAgeMs: 30_000 });
        }
      } catch (error) {
        setState((current) => ({ ...current, user: firebaseUser, profile: null, loading: false, error: error?.message || 'Could not load your account.' }));
      }
    });

    return unsubscribe;
  }, []);

  const value = useMemo(() => ({
    ...state,
    isDemoMode: !isFirebaseConfigured,
    refreshProfile,
    login: async (payload) => {
      const result = await loginWithEmail(payload);
      queryClient.clear();
      const resolvedProfile = await resolveOnboardingProfile(result.profile);
      const bakayiseIdentity = await getBakayiseIdentity(result.user).catch(() => null);
      setState((current) => {
        const linkedCentralProfile = bakayiseIdentity && current.centralUid === bakayiseIdentity.uid ? current.centralProfile : null;
        return {
          ...current,
          user: result.user,
          profile: linkedCentralProfile ? mergeCentralAccountProfile(resolvedProfile, linkedCentralProfile) : resolvedProfile,
          bakayiseIdentity,
          centralProfile: linkedCentralProfile,
          loading: false,
          error: null,
        };
      });
      return { ...result, profile: resolvedProfile };
    },
    loginWithGoogle: async (options) => {
      const result = await signInWithGoogle(options);
      queryClient.clear();
      const resolvedProfile = await resolveOnboardingProfile(result.profile);
      const bakayiseIdentity = await getBakayiseIdentity(result.user).catch(() => null);
      setState((current) => {
        const linkedCentralProfile = bakayiseIdentity && current.centralUid === bakayiseIdentity.uid ? current.centralProfile : null;
        return {
          ...current,
          user: result.user,
          profile: linkedCentralProfile ? mergeCentralAccountProfile(resolvedProfile, linkedCentralProfile) : resolvedProfile,
          bakayiseIdentity,
          centralProfile: linkedCentralProfile,
          loading: false,
          error: null,
        };
      });
      return { ...result, profile: resolvedProfile };
    },
    logout: async () => {
      await logout();
      queryClient.clear();
      setState({ user: null, profile: null, loading: false, error: null, bakayiseIdentity: null, centralUid: null, centralProfile: null });
    },
    beginBakayiseSignIn,
    completeBakayiseCallback: async () => {
      const result = await consumeBakayiseCallback();
      queryClient.clear();
      const resolvedProfile = await resolveOnboardingProfile(result.profile);
      setState((current) => ({
        ...current,
        user: result.user,
        profile: result.centralProfile ? mergeCentralAccountProfile(resolvedProfile, result.centralProfile) : resolvedProfile,
        bakayiseIdentity: result.bakayiseIdentity,
        centralUid: result.bakayiseIdentity?.uid || null,
        centralProfile: result.centralProfile || null,
        loading: false,
        error: null,
      }));
      return { ...result, profile: resolvedProfile };
    },
    completeBakayiseSignup: async (payload) => {
      const result = await completeBakayiseSignup(payload);
      queryClient.clear();
      const resolvedProfile = await resolveOnboardingProfile(result.profile);
      setState((current) => ({
        ...current,
        user: result.user,
        profile: current.centralProfile && current.centralUid === current.bakayiseIdentity?.uid
          ? mergeCentralAccountProfile(resolvedProfile, current.centralProfile) : resolvedProfile,
        loading: false,
        error: null,
      }));
      return { ...result, profile: resolvedProfile };
    },
    completeManagedStudentInvite: async (payload) => {
      const result = await redeemStudentInvite(payload);
      queryClient.clear();
      const resolvedProfile = await resolveOnboardingProfile(result.profile);
      setState({ user: result.user, profile: resolvedProfile, loading: false, error: null, bakayiseIdentity: null, centralUid: null, centralProfile: null });
      return { ...result, profile: resolvedProfile };
    },
    completeAccountSetup: async (payload) => {
      const result = await saveAccountSetup(payload);
      const profile = await getUserProfile(result.uid);
      const resolvedProfile = await resolveOnboardingProfile(profile);
      setState((current) => ({
        ...current,
        profile: current.centralProfile && current.centralUid === current.bakayiseIdentity?.uid
          ? mergeCentralAccountProfile(resolvedProfile, current.centralProfile) : resolvedProfile,
        loading: false,
        error: null,
      }));
      return resolvedProfile;
    },
    updateStudentOnboarding: async (payload) => {
      const updated = await updateStudentOnboarding(payload);
      setState((current) => ({
        ...current,
        profile: { ...current.profile, ...updated },
      }));
      return updated;
    },
    setProfileCompletionStatus: async (status) => {
      const uid = state.profile?.uid;
      if (!uid) throw new Error('Your account profile is not available.');
      const updated = await updateProfileCompletionStatus({ uid, status });
      setState((current) => ({
        ...current,
        profile: { ...current.profile, ...updated, onboardingStatusCheckFailed: false, onboardingStatusCheckError: '' },
      }));
      return updated;
    },
    acceptProfileUpdate: (profile) => {
      if (!profile) return;
      setState((current) => {
        if (current.profile?.uid !== profile.uid
          || current.profile.profileCompletionStatus === profile.profileCompletionStatus) return current;
        return { ...current, profile: { ...current.profile, profileCompletionStatus: profile.profileCompletionStatus } };
      });
    },
    retryProfileCompletionCheck: async () => {
      if (!state.profile) return null;
      const resolved = await resolveOnboardingProfile(state.profile);
      setState((current) => ({ ...current, profile: resolved, error: null }));
      return resolved;
    },
    loginAsDemo: async (email) => {
      const mockUser = mockUsers[email];
      if (!mockUser) throw new Error('Unknown demo account');
      queryClient.clear();
      const resolvedProfile = await resolveOnboardingProfile(mockUser);
      setState({ user: mockUser, profile: resolvedProfile, loading: false, error: null, bakayiseIdentity: null, centralUid: null, centralProfile: null });
      return resolvedProfile;
    },
  }), [state]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};
