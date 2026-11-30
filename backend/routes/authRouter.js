const express = require('express');
const { registerUser, loginUser, forgotPassword, refreshToken, validateStudent, logoutUser } = require('../controllers/authController');
const { validateUser } = require('../middleware/validateUser');
const userModel = require('../models/User');
const { sanitizeFinalEvaluationForStudent } = require('../services/finalMarksService');

const router = express.Router();
const rateLimit = require('express-rate-limit');

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 10, // Limit each IP to 10 login requests per windowMs
    message: { success: false, message: "Too many login attempts, please try again later." }
});

router.post('/register', registerUser);

router.post('/login', loginLimiter, loginUser);

router.post('/forgot-password', forgotPassword);

router.post('/refresh-token', refreshToken);

router.get('/validateUser', validateUser, (req, res) => {
     res.send({ auth: true, user: req.user });
});

router.get('/getData', validateUser, async (req, res) => {
     let user = await userModel.findOne({ _id: req.user._id }).select('-password');
     
     if (user.role === 'admin') {
          user = await user.populate('roomsCreated');
     } else {
          user = await user.populate('projects');
          const safeUser = user.toObject();
          safeUser.projects = (safeUser.projects || []).map((proj) => {
               const sanitizedFinal = sanitizeFinalEvaluationForStudent(proj.finalEvaluation);
               const copy = { ...proj, finalEvaluation: sanitizedFinal };
               if (sanitizedFinal.status !== 'PUBLISHED') {
                    delete copy.teacherEvaluationSummary;
               }
               return copy;
          });
          return res.send({ success: true, user: safeUser });
     }

     res.send({ success: true, user: user });     
});

router.post('/validateStudent', validateUser, validateStudent);

router.post('/logoutUser', validateUser, logoutUser);

module.exports = router; 