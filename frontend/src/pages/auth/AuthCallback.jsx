import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

export default function AuthCallback() {
  const navigate = useNavigate();

  useEffect(() => {
    const handleCallback = async () => {
      try {
        // Get the session from Supabase
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error || !session) {
          console.error('No session found:', error);
          navigate('/auth/login');
          return;
        }

        const token = session.access_token;

        // Fetch user profile from backend
        const response = await fetch(`${API_BASE}/auth/me`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        if (response.ok) {
          const data = await response.json();
          const user = data.user || data;

          // If missing phone or DOB, redirect to CompleteProfile
          if (!user.phone_number || !user.DOB) {
            navigate('/auth/complete-profile', {
              state: {
                metadata: {
                  uid: user.user_id || user.id,
                  email: user.email,
                  name: user.name,
                },
              },
            });
          } else {
            // Profile complete – redirect based on role
            const role = user.role || 'student';
            const dashboardPath = role === 'tutor' ? '/tutor' : '/student';
            navigate(dashboardPath);
          }
        } else {
          // User not found in DB – go to CompleteProfile with minimal data
          navigate('/auth/complete-profile', {
            state: {
              metadata: {
                uid: session.user.id,
                email: session.user.email,
                name: session.user.user_metadata?.name || '',
              },
            },
          });
        }
      } catch (err) {
        console.error('Auth callback error:', err);
        navigate('/auth/login');
      }
    };

    handleCallback();
  }, [navigate]);

  return (
    <div className="flex items-center justify-center min-h-screen bg-[#060b13]">
      <div className="text-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500 mx-auto"></div>
        <p className="mt-4 text-gray-400">Completing login...</p>
      </div>
    </div>
  );
}