const supabase = require('../config/supabase');
const {
  validateEmail,
  validatePasswordPolicy,
  validateSriLankanPhone,
  validateAgeLimit,
  validateFullName,
} = require('../services/authService');

// ------------------------------------------------------------
// Helper: get role_id from role_name
// ------------------------------------------------------------
const getRoleId = async (roleName) => {
  const { data, error } = await supabase
    .from('roles')
    .select('role_id')
    .eq('role_name', roleName)
    .single();
  if (error || !data) throw new Error(`Invalid role: ${roleName}`);
  return data.role_id;
};

// ------------------------------------------------------------
// Helper: fetch full user profile (with role name and profile data)
// ------------------------------------------------------------
const fetchUserProfile = async (userId) => {
  // 1. Get base user from `uses` with role name
  const { data: user, error } = await supabase
    .from('uses')
    .select(`
      *,
      roles (role_name)
    `)
    .eq('user_id', userId)
    .single();
  if (error) throw new Error(error.message);

  // 2. Fetch role-specific profile
  let profile = null;
  const roleName = user.roles.role_name;
  if (roleName === 'student') {
    const { data: sp } = await supabase
      .from('student_profiles')
      .select('*')
      .eq('student_id', userId)
      .single();
    profile = sp;
  } else if (roleName === 'tutor') {
    const { data: tp } = await supabase
      .from('tutor_profiles')
      .select('*')
      .eq('tutor_id', userId)
      .single();
    profile = tp;
    // fetch qualifications
    const { data: quals } = await supabase
      .from('tutor_qualifications')
      .select('qualification_name')
      .eq('tutor_id', userId);
    if (quals) profile.qualifications = quals.map(q => q.qualification_name);
  }

  return {
    user_id: user.user_id,
    name: user.name,
    email: user.email,
    phone_number: user.phone_number,
    dob: user.dob, // changed from DOB to dob (case-sensitive)
    status: user.status,
    role: roleName,
    profile,
  };
};

// ------------------------------------------------------------
// 1. Register a new user (email/password)
// ------------------------------------------------------------
exports.registerUser = async (req, res, next) => {
  try {
    const {
      uid,              // from Supabase Auth (after signUp)
      email,
      name,
      phone,
      dob,
      role,             // 'student' or 'tutor'
      university,
      qualifications,   // string or array of strings
      certificateData,  // base64 string (for tutor)
    } = req.body;

    // ---- Validation ----
    if (!uid || !email || !name || !phone || !dob || !role) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    if (!validateEmail(email)) {
      return res.status(400).json({ error: 'Invalid email format' });
    }
    if (!validateFullName(name)) {
      return res.status(400).json({ error: 'Name must contain only letters and spaces (min 3 chars)' });
    }
    if (!validateSriLankanPhone(phone)) {
      return res.status(400).json({ error: 'Invalid Sri Lankan phone number' });
    }
    if (!validateAgeLimit(dob)) {
      return res.status(400).json({ error: 'You must be at least 15 years old' });
    }
    if (role === 'tutor') {
      if (!university) return res.status(400).json({ error: 'University is required for tutors' });
      if (!certificateData) return res.status(400).json({ error: 'Certificate is required for tutors' });
    }

    // ---- Insert into `uses` ----
    const roleId = await getRoleId(role);
    const userRecord = {
      user_id: uid,
      name,
      email,
      phone_number: phone,
      dob,                     // column name is "dob" (lowercase)
      status: role === 'tutor' ? 'pending' : 'active',
      created_at: new Date().toISOString(),
      roles_role_id: roleId,
      // password is managed by Supabase Auth, leave it null
    };

    const { error: upsertError } = await supabase
      .from('uses')
      .upsert(userRecord, { onConflict: 'user_id' });
    if (upsertError) {
      console.error('Supabase upsert error:', upsertError);
      throw new Error(upsertError.message);
    }

    // ---- Role-specific profile ----
    if (role === 'student') {
      const studentProfile = {
        student_id: uid,
        target_exam: null,
        target_date: null,
      };
      const { error: spError } = await supabase
        .from('student_profiles')
        .upsert(studentProfile, { onConflict: 'student_id' });
      if (spError) throw new Error(spError.message);
    } 
    else if (role === 'tutor') {
      // Upload certificate to Supabase Storage
      let certificateUrl = null;
      if (certificateData) {
        const base64Data = certificateData.split(';base64,').pop();
        const fileBuffer = Buffer.from(base64Data, 'base64');
        const filePath = `tutors/${uid}/certificate.pdf`;
        const { error: uploadError } = await supabase.storage
          .from('certificates')
          .upload(filePath, fileBuffer, { contentType: 'application/pdf' });
        if (uploadError) throw new Error('Certificate upload failed');
        const { data: urlData } = supabase.storage.from('certificates').getPublicUrl(filePath);
        certificateUrl = urlData.publicUrl;
      }

      const tutorProfile = {
        tutor_id: uid,
        university,
        certificate_url: certificateUrl,
        verification_status: 'pending',
      };
      const { error: tpError } = await supabase
        .from('tutor_profiles')
        .upsert(tutorProfile, { onConflict: 'tutor_id' });
      if (tpError) throw new Error(tpError.message);

      // Insert qualifications (one per string)
      if (qualifications) {
        const qualList = Array.isArray(qualifications) ? qualifications : [qualifications];
        for (const q of qualList) {
          if (q.trim()) {
            const qualRecord = {
              qualification_name: q.trim(),
              tutor_id: uid,
            };
            const { error: qError } = await supabase
              .from('tutor_qualifications')
              .insert([qualRecord]);
            if (qError) console.warn('Qualification insert failed:', qError.message);
          }
        }
      }
    }

    const createdUser = await fetchUserProfile(uid);
    res.status(201).json({
      message: 'User registered successfully',
      user: createdUser,
    });
  } catch (err) {
    console.error('Registration error:', err);
    next(err);
  }
};

// ------------------------------------------------------------
// 2. Login with email/password
// ------------------------------------------------------------
exports.loginUser = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    // Sign in with Supabase Auth
    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (authError) {
      // Return a clear error message for invalid credentials
      if (authError.message === 'Invalid login credentials') {
        return res.status(401).json({ error: 'Invalid email or password' });
      }
      throw new Error(authError.message);
    }

    const userId = authData.user.id;

    // Fetch full profile from our `uses` table
    const userProfile = await fetchUserProfile(userId);

    res.json({
      message: 'Login successful',
      user: userProfile,
      session: {
        access_token: authData.session.access_token,
        refresh_token: authData.session.refresh_token,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    next(err);
  }
};

// ------------------------------------------------------------
// 3. Complete Google registration (missing phone/dob)
// ------------------------------------------------------------
exports.completeGoogleRegistration = async (req, res, next) => {
  try {
    const { uid, email, name, phone, dob, role = 'student' } = req.body;

    if (!uid || !email || !phone || !dob) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    if (!validateSriLankanPhone(phone)) {
      return res.status(400).json({ error: 'Invalid Sri Lankan phone number' });
    }
    if (!validateAgeLimit(dob)) {
      return res.status(400).json({ error: 'You must be at least 15 years old' });
    }

    const roleId = await getRoleId(role);

    // Update `uses` with phone, dob, name (if missing), status active
    const updateData = {
      phone_number: phone,
      dob,            // changed to 'dob'
      name: name || '',
      status: 'active',
      roles_role_id: roleId,
    };
    const { error: updateError } = await supabase
      .from('uses')
      .update(updateData)
      .eq('user_id', uid);
    if (updateError) throw new Error(updateError.message);

    // Insert student profile (Google sign-ups are always students)
    const studentProfile = {
      student_id: uid,
      target_exam: null,
      target_date: null,
    };
    const { error: spError } = await supabase
      .from('student_profiles')
      .upsert(studentProfile, { onConflict: 'student_id' });
    if (spError) throw new Error(spError.message);

    const userProfile = await fetchUserProfile(uid);
    res.json({
      message: 'Google registration completed',
      user: userProfile,
    });
  } catch (err) {
    console.error('Google completion error:', err);
    next(err);
  }
};

// ------------------------------------------------------------
// 4. Get user profile by ID (used by /api/auth/me)
// ------------------------------------------------------------
exports.getUserProfile = async (req, res, next) => {
  try {
    const { id } = req.params;
    const userProfile = await fetchUserProfile(id);
    res.json(userProfile);
  } catch (err) {
    console.error('Profile fetch error:', err);
    next(err);
  }
};