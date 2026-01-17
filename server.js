const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const pdfParse = require('pdf-parse');
const Database = require('better-sqlite3');
const session = require('express-session');

// Import the orders router
const ordersRouter = require('./routes/orders');

const app = express();
const PORT = 3001;

// ============================================
// DATABASE SETUP
// ============================================

// Initialize SQLite database
const db = new Database('./printhub.db');

// Initialize orders table with support for multiple files
db.exec(`
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    customerName TEXT NOT NULL,
    phone TEXT NOT NULL,
    files TEXT NOT NULL,
    totalPages INTEGER DEFAULT 0,
    totalPrice INTEGER DEFAULT 0,
    copies INTEGER DEFAULT 1,
    binding INTEGER DEFAULT 0,
    status TEXT DEFAULT 'pending',
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// ============================================
// MIDDLEWARE
// ============================================

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use('/uploads', express.static('uploads'));

// Session middleware for admin authentication
app.use(session({
  secret: 'printhub-secret-key',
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
// This handles all order-related routes including:
// - GET /api/orders - Get all orders
// - POST /api/orders - Create new order with multiple PDFs
// - GET /api/orders/:id - Get single order
// - PUT /api/orders/:id/status - Update order status
// - DELETE /api/orders/:id - Delete order
app.use('/api/orders', ordersRouter);

// ============================================
// ADMIN ROUTES
// ============================================

// Admin login
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body;
  
  // Simple admin authentication (in production, use proper authentication)
  if (username === 'ADMIN2' && password === '@printhub') {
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
app.get('/api/admin/stats', (req, res) => {
  try {
    const totalOrders = db.prepare('SELECT COUNT(*) as count FROM orders').get().count;
    const pendingOrders = db.prepare("SELECT COUNT(*) as count FROM orders WHERE status = 'Pending'").get().count;
    const completedOrders = db.prepare("SELECT COUNT(*) as count FROM orders WHERE status = 'Completed'").get().count;
    const printingOrders = db.prepare("SELECT COUNT(*) as count FROM orders WHERE status = 'Printing'").get().count;
    const newOrders = db.prepare("SELECT * FROM orders WHERE status = 'Pending' ORDER BY createdAt DESC").all();
    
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
 * 
 * This endpoint is used by the frontend to preview
 * page counts before submitting the order.
 * 
 * Expected: multipart form data with 'file' field
 * Returns: { pages: number, price: number, fileName: string }
 */
app.post('/api/analyze-pdf', upload.single('file'), async (req, res) => {
  try {
    // Check if file was uploaded
    if (!req.file) {
      return res.status(400).json({ 
        error: 'No file uploaded',
        pages: 0,
        price: 0
      });
    }

    const filePath = req.file.path;
    const fileExt = path.extname(req.file.originalname).toLowerCase();

    // Only process PDF files
    if (fileExt !== '.pdf') {
      return res.json({
        pages: 1,
        price: 2, // Default: 1 page × ₹2
        message: 'Non-PDF file, using default page count'
      });
    }

    // Read and parse the PDF file
    const dataBuffer = fs.readFileSync(filePath);
    const data = await pdfParse(dataBuffer);
    
    // Get page count from PDF metadata
    const pageCount = data.numpages || 1;
    
    // Calculate price: ₹2 per page
    const pricePerPage = 2;
    const totalPrice = pageCount * pricePerPage;

    console.log(`📄 PDF Analyzed: ${req.file.originalname} - ${pageCount} pages - ₹${totalPrice}`);

    // Return page count and price to frontend
    res.json({
      pages: pageCount,
      price: totalPrice,
      fileName: req.file.originalname,
      message: `PDF has ${pageCount} page${pageCount > 1 ? 's' : ''}`
    });

  } catch (error) {
    console.error('Error analyzing PDF:', error);
    
    // Return default values on error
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

