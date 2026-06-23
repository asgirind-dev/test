const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { protect, authorizeRoles } = require('../middleware/authMiddleware');

// ==========================================
// PUBLIC ROUTES (No Token Required)
// ==========================================
router.post('/register', authController.registerUser);
router.post('/login', authController.loginUser);
router.post('/complete-google-registration', authController.completeGoogleRegistration);

// ==========================================
// PROTECTED ROUTES (Valid Token Required)
// ==========================================
router.get('/me', protect, async (req, res) => {
  res.status(200).json({
    success: true,
    message: 'User context resolved successfully.',
    user: req.user,
  });
});

// Example of role-protected route (only for tutors)
router.get('/tutor-only', protect, authorizeRoles('tutor'), (req, res) => {
  res.json({ message: 'Welcome, tutor!' });
});

module.exports = router;