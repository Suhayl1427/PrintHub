const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const pdfParse = require('pdf-parse');
const session = require('express-session');

// Import the orders router and Order model
const ordersRouter = require('./routes/orders');
const Order = require('./models/Order');

const app = express();
const PORT = process.env.PORT || 3001;

// ============================================
// MONGODB ATLAS CONNECTION
// ============================================

/**
 * Connect to MongoDB Atlas and start server
 * Uses process.env.MONGO_URI for Render deployment
 */
async function startServer() {
  try {
    // Connect to MongoDB Atlas
    await mongoose.connect(process.env.MONGO_URI);
    console.log('✅ Connected to MongoDB Atlas');
    
    // ============================================
    // MIDDLEWARE
    // ============================================
    
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use(express.static('public'));
    app.use('/uploads', express.static('uploads'));
    
    // Session middleware for admin authentication
    app.use(session({
      secret: process.env.SESSION_SECRET || 'printhub-secret-key',
      resave: false,
      saveUninitialized: false
    }));
    
    // ============================================
    // MULTER CONFIGURATION (for PDF analysis endpoint)
    // ============================================
    
    const storage = multer.diskStorage({
      destination: (req, file, cb) => {
        cb(null, 'uploads/');
      },
      filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + '-' + file.originalname);
      }
    });
    
    const upload = multer({ 
      storage: storage,
      limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit
      fileFilter: (req, file, cb) => {
        const allowedTypes = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png'];
        const ext = path.extname(file.originalname).toLowerCase();
        if (allowedTypes.includes(ext)) {
          cb(null, true);
        } else {
          cb(new Error('Invalid file type. Allowed: PDF, DOC, DOCX, JPG, PNG'));
        }
      }
    });
    
    // ============================================
    // PAGE ROUTES
    // ============================================
    
    // Serve the main pages
    app.get('/', (req, res) => {
      res.sendFile(path.join(__dirname, 'public', 'index.html'));
    });
    
    app.get('/order', (req, res) => {
      res.sendFile(path.join(__dirname, 'public', 'order.html'));
    });
    
    app.get('/tracking', (req, res) => {
      res.sendFile(path.join(__dirname, 'public', 'tracking.html'));
    });
    
    app.get('/admin', (req, res) => {
      res.sendFile(path.join(__dirname, 'public', 'admin.html'));
    });
    
    // ============================================
    // API ROUTES - ORDERS
    // ============================================
    
    // Use the orders router from routes/orders.js
    app.use('/api/orders', ordersRouter);
    
    // ============================================
    // ADMIN ROUTES
    // ============================================
    
    // Admin login
    app.post('/api/admin/login', (req, res) => {
      const { username, password } = req.body;
      
      // Simple admin authentication (in production, use proper authentication)
      if (username === process.env.ADMIN_USERNAME && password === process.env.ADMIN_PASSWORD) {
        req.session.isAdmin = true;
        res.json({ success: true, message: 'Login successful' });
      } else {
        res.status(401).json({ error: 'Invalid credentials' });
      }
    });
    
    // Admin logout
    app.post('/api/admin/logout', (req, res) => {
      req.session.destroy();
      res.json({ success: true });
    });
    
    // Check admin session
    app.get('/api/admin/check', (req, res) => {
      res.json({ isAdmin: !!req.session.isAdmin });
    });
    
    // Get dashboard stats
    app.get('/api/admin/stats', async (req, res) => {
      try {
        const totalOrders = await Order.countDocuments();
        const pendingOrders = await Order.countDocuments({ status: 'Pending' });
        const completedOrders = await Order.countDocuments({ status: 'completed' });
        const printingOrders = await Order.countDocuments({ status: 'printing' });
        const newOrders = await Order.find({ status: 'Pending' }).sort({ createdAt: -1 }).limit(5);
        
        res.json({
          totalOrders,
          pendingOrders,
          completedOrders,
          printingOrders,
          newOrders
        });
      } catch (error) {
        console.error('Error fetching stats:', error);
        res.status(500).json({ error: 'Failed to fetch stats' });
      }
    });
    
    // ============================================
    // FILE SERVING & UTILITY ROUTES
    // ============================================
    
    // Serve uploaded files
    app.get('/api/files/:filename', (req, res) => {
      const filename = req.params.filename;
      const filePath = path.join(__dirname, 'uploads', filename);
      
      if (fs.existsSync(filePath)) {
        res.sendFile(filePath);
      } else {
        res.status(404).json({ error: 'File not found' });
      }
    });
    
    // ============================================
    // PDF PAGE COUNTING API
    // ============================================
    
    /**
     * Analyze uploaded PDF to count pages and calculate price
     * POST /api/analyze-pdf
     */
    app.post('/api/analyze-pdf', upload.single('file'), async (req, res) => {
      try {
        if (!req.file) {
          return res.status(400).json({ 
            error: 'No file uploaded',
            pages: 0,
            price: 0
          });
        }
    
        const filePath = req.file.path;
        const fileExt = path.extname(req.file.originalname).toLowerCase();
    
        if (fileExt !== '.pdf') {
          return res.json({
            pages: 1,
            price: 2,
            message: 'Non-PDF file, using default page count'
          });
        }
    
        const dataBuffer = fs.readFileSync(filePath);
        const data = await pdfParse(dataBuffer);
        
        const pageCount = data.numpages || 1;
        const pricePerPage = 2;
        const totalPrice = pageCount * pricePerPage;
    
        console.log(`📄 PDF Analyzed: ${req.file.originalname} - ${pageCount} pages - ₹${totalPrice}`);
    
        res.json({
          pages: pageCount,
          price: totalPrice,
          fileName: req.file.originalname,
          message: `PDF has ${pageCount} page${pageCount > 1 ? 's' : ''}`
        });
    
      } catch (error) {
        console.error('Error analyzing PDF:', error);
        
        res.status(500).json({
          error: 'Failed to analyze PDF',
          pages: 1,
          price: 2,
          message: 'Using default values due to analysis error'
        });
      }
    });
    
    // ============================================
    // SERVER STARTUP
    // ============================================
    
    app.listen(PORT, () => {
      console.log(`🚀 PRINTHUB Server running at http://localhost:${PORT}`);
      console.log(`📋 Admin Panel: http://localhost:${PORT}/admin`);
      console.log(`📦 Place Order: http://localhost:${PORT}/order`);
    });
    
  } catch (error) {
    console.error('❌ Failed to connect to MongoDB:', error.message);
    console.log('⚠️ Server cannot start without database connection');
    process.exit(1);
  }
}

// Start the server
startServer();

// Handle connection events
mongoose.connection.on('disconnected', () => {
  console.log('⚠️ MongoDB disconnected');
});

mongoose.connection.on('error', (err) => {
  console.error('MongoDB connection error:', err);
});

