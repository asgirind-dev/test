const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

// Get user profile by ID (protected)
router.get('/:id', protect, authController.getUserProfile);

module.exports = router;