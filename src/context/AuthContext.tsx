import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  ApiConnectionError,
  bootstrapInitialAdmin,
  changeUserPassword,
  fetchBootstrapStatus,
  fetchCurrentUser,
  loginUser,
  logoutUser,
  registerUnauthorizedHandler,
  registerUser,
  updateProfile as apiUpdateProfile,
} from '../services/api';
import type { AuthUser, BootstrapStatus } from '../types/auth';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  bootstrapStatus: BootstrapStatus | null;
  sessionExpiredNotice: string | null;
  clearSessionNotice: () => void;
  refreshSession: () => Promise<void>;
  login: (payload: {
    email: string;
    password: string;
    rememberMe: boolean;
  }) => Promise<AuthUser>;
  register: (payload: {
    fullName: string;
    email: string;
    password: string;
    confirmPassword: string;
    acceptTerms: boolean;
  }) => Promise<{ user: AuthUser; message: string }>;
  bootstrapAdmin: (payload: {
    fullName: string;
    email: string;
    password: string;
  }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  updateProfile: (fullName: string) => Promise<AuthUser>;
  changePassword: (payload: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) => Promise<string>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus | null>(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(null);

  const refreshSession = useCallback(async () => {
    setLoading(true);
    try {
      const [statusResult, meResult] = await Promise.allSettled([
        fetchBootstrapStatus(),
        fetchCurrentUser(),
      ]);

      if (statusResult.status === 'fulfilled') {
        setBootstrapStatus(statusResult.value);
      }
      if (meResult.status === 'fulfilled') {
        setUser(meResult.value.user);
      } else {
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      setUser((prev) => {
        if (prev) {
          setSessionExpiredNotice('Your session expired or was revoked. Please sign in again.');
        }
        return null;
      });
    });
    return () => registerUnauthorizedHandler(null);
  }, []);

  const login = useCallback(
    async (payload: { email: string; password: string; rememberMe: boolean }) => {
      const res = await loginUser(payload);
      setSessionExpiredNotice(null);
      setUser(res.user);
      return res.user;
    },
    []
  );

  const register = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      password: string;
      confirmPassword: string;
      acceptTerms: boolean;
    }) => {
      const res = await registerUser(payload);
      return res;
    },
    []
  );

  const bootstrapAdmin = useCallback(
    async (payload: { fullName: string; email: string; password: string }) => {
      const res = await bootstrapInitialAdmin(payload);
      setSessionExpiredNotice(null);
      setUser(res.user);
      setBootstrapStatus((prev) =>
        prev ? { ...prev, hasAdmin: true } : { hasAdmin: true, allowPublicRegistration: true, envBootstrapConfigured: false }
      );
      return res.user;
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await logoutUser();
    } catch (err) {
      if (!(err instanceof ApiConnectionError)) {
        // Ignore network errors on logout cleanup
      }
    } finally {
      setUser(null);
      setSessionExpiredNotice(null);
    }
  }, []);

  const updateProfile = useCallback(async (fullName: string) => {
    const res = await apiUpdateProfile(fullName);
    setUser(res.user);
    return res.user;
  }, []);

  const changePassword = useCallback(
    async (payload: {
      currentPassword: string;
      newPassword: string;
      confirmPassword: string;
    }) => {
      const res = await changeUserPassword(payload);
      return res.message;
    },
    []
  );

  const clearSessionNotice = useCallback(() => {
    setSessionExpiredNotice(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        bootstrapStatus,
        sessionExpiredNotice,
        clearSessionNotice,
        refreshSession,
        login,
        register,
        bootstrapAdmin,
        logout,
        updateProfile,
        changePassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
