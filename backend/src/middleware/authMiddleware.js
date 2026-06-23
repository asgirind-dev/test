const supabase = require('../config/supabase');

// ------------------------------------------------------------
// 1. Authentication Middleware (protect)
// ------------------------------------------------------------
const protect = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized, no token provided.',
    });
  }

  try {
    // Verify token with Supabase
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) {
      throw new Error('Invalid or expired token');
    }

    // Fetch additional user data from `uses` table (including role)
    const { data: dbUser, error: dbError } = await supabase
      .from('uses')
      .select(`
        *,
        roles (role_name)
      `)
      .eq('user_id', user.id)
      .single();

    if (dbError) {
      // If user not found in `uses`, maybe it's a new Google user who hasn't completed profile.
      req.user = {
        uid: user.id,
        email: user.email,
        role: 'unknown',
        ...user,
      };
    } else {
      req.user = {
        uid: user.id,
        email: user.email,
        name: dbUser.name,
        phone_number: dbUser.phone_number,
        DOB: dbUser.DOB,
        status: dbUser.status,
        role: dbUser.roles.role_name,
        ...user,
      };
    }

    next();
  } catch (error) {
    console.error('Auth middleware error:', error.message);
    return res.status(401).json({
      success: false,
      message: 'Not authorized, token validation failed.',
    });
  }
};

// ------------------------------------------------------------
// 2. Role-Based Authorization Middleware
// ------------------------------------------------------------
const authorizeRoles = (...allowedRoles) => {
  return (req, res, next) => {
    const userRole = req.user?.role;
    if (!userRole || !allowedRoles.includes(userRole)) {
      return res.status(403).json({
        success: false,
        message: `Forbidden: Access denied for role '${userRole || 'unknown'}'.`,
      });
    }
    next();
  };
};

module.exports = { protect, authorizeRoles };