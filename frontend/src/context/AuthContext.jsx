// context/AuthContext.jsx
import { createContext, useContext, useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [loading, setLoading] = useState(true);
  const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

  // ---------- Helper: fetch user profile from backend ----------
  const fetchUserProfile = async (accessToken) => {
    try {
      const response = await fetch(`${API_BASE}/auth/me`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (!response.ok) throw new Error('Failed to fetch user profile');
      const data = await response.json();
      return data.user || data;
    } catch (err) {
      console.error('Error fetching user profile:', err);
      return null;
    }
  };

  // ---------- 1. Register ----------
  const register = async (email, password, userData, role) => {
    try {
      // 1. Sign up with Supabase Auth
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { role, name: userData.name },
        },
      });
      if (authError) throw new Error(authError.message);

      const uid = authData.user.id;

      // 2. Call backend to store additional profile data
      const response = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid,
          email,
          name: userData.name,
          phone: userData.phone,
          dob: userData.dob,
          role,
          university: userData.university,
          qualifications: userData.qualifications,
          certificateData: userData.certificateData,
        }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Registration failed');

      return data.user;
    } catch (error) {
      console.error('Registration Error:', error);
      throw error;
    }
  };

  // ---------- 2. Login (email/password) ----------
  const login = async (email, password) => {
    try {
      setLoading(true);
      const response = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Login failed');

      // If profile incomplete (for Google users), return special status
      if (data.status === 'profile_incomplete') {
        return data; // let component handle redirect
      }

      const authenticatedUser = data.user || data;
      if (!authenticatedUser) throw new Error('Invalid user profile returned');

      // Store session
      if (data.session?.access_token) {
        localStorage.setItem('token', data.session.access_token);
      }
      localStorage.setItem('user', JSON.stringify(authenticatedUser));

      setUser(authenticatedUser);
      setRole(authenticatedUser.role);

      return authenticatedUser;
    } catch (error) {
      console.error('Login Error:', error);
      throw error;
    } finally {
      setLoading(false);
    }
  };

  // ---------- 3. Google Login (redirect flow) ----------
  const loginWithGoogle = async () => {
    try {
      setLoading(true);
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (error) throw new Error(error.message);
    } catch (error) {
      console.error('Google Login Error:', error);
      throw error;
    } finally {
      setLoading(false);
    }
  };

  // ---------- 4. Logout ----------
  const logout = async () => {
    try {
      setLoading(true);
      await supabase.auth.signOut();
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      setUser(null);
      setRole(null);
    } catch (error) {
      console.error('Logout Error:', error);
    } finally {
      setLoading(false);
    }
  };

  // ---------- 5. Session Sync ----------
  useEffect(() => {
    // Restore from localStorage on initial load
    const savedUser = localStorage.getItem('user');
    const savedToken = localStorage.getItem('token');
    if (savedUser && savedToken) {
      try {
        const parsed = JSON.parse(savedUser);
        setUser(parsed);
        setRole(parsed.role);
      } catch (e) {
        console.error('Failed to parse stored user', e);
      }
    }

    // Listen for auth changes
    const { data: listener } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (session) {
          // Fetch fresh user profile from backend
          const userData = await fetchUserProfile(session.access_token);
          if (userData) {
            localStorage.setItem('token', session.access_token);
            localStorage.setItem('user', JSON.stringify(userData));
            setUser(userData);
            setRole(userData.role);
          }
        } else {
          // User signed out
          localStorage.removeItem('token');
          localStorage.removeItem('user');
          setUser(null);
          setRole(null);
        }
        setLoading(false);
      }
    );

    // Initial session check
    const checkSession = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        const userData = await fetchUserProfile(session.access_token);
        if (userData) {
          localStorage.setItem('token', session.access_token);
          localStorage.setItem('user', JSON.stringify(userData));
          setUser(userData);
          setRole(userData.role);
        }
      }
      setLoading(false);
    };
    checkSession();

    // Cleanup listener
    return () => {
      listener?.subscription?.unsubscribe();
    };
  }, []);

  // ---------- Provide context ----------
  return (
    <AuthContext.Provider
      value={{
        user,
        role,
        loading,
        register,
        login,
        loginWithGoogle,
        logout,
      }}
    >
      {!loading && children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};