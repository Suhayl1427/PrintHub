const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const pdfParse = require('pdf-parse');

// SQLite database setup
const sqlite3 = require('sqlite3').verbose();
const dbPath = path.join(__dirname, '..', 'printhub.db');
const db = new sqlite3.Database(dbPath);

// ============================================
// MULTER CONFIGURATION FOR MULTIPLE PDF FILES
// ============================================

/**
 * Configure multer to handle multiple PDF file uploads
 * - Files are saved to 'uploads/' directory
 * - Each filename gets a unique timestamp prefix
 * - Only PDF files are allowed
 * - Max 50MB per file
 */
const storage = multer.diskStorage({
  // Destination folder for uploaded files
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  
  // Generate unique filename to prevent conflicts
  filename: (req, file, cb) => {
    // Format: timestamp-originalname (e.g., 1699999999-document.pdf)
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname);
  }
});

// File filter: Only accept PDF files
const fileFilter = (req, file, cb) => {
  const allowedTypes = ['application/pdf'];
  const ext = path.extname(file.originalname).toLowerCase();
  
  if (allowedTypes.includes(file.mimetype) || ext === '.pdf') {
    cb(null, true); // Accept file
  } else {
    cb(new Error('Only PDF files are allowed!'), false); // Reject file
  }
};

// Multer configuration
const upload = multer({
  storage: storage,
  limits: { 
    fileSize: 50 * 1024 * 1024 // 50MB limit per file
  },
  fileFilter: fileFilter
});

// ============================================
// DATABASE INITIALIZATION
// ============================================

// Initialize orders table with support for multiple files
db.serialize(() => {
  // Check if table exists, if not create it
  db.run(`CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customerName TEXT NOT NULL,
    phone TEXT NOT NULL,
    -- Store files as JSON array: [{"filename": "file1.pdf", "pages": 5}, ...]
    files TEXT NOT NULL,
    -- Store total page count across all files
    totalPages INTEGER DEFAULT 0,
    -- Store total price (₹2 per page × totalPages + ₹50 if binding)
    totalPrice INTEGER DEFAULT 0,
    copies INTEGER DEFAULT 1,
    binding INTEGER DEFAULT 0,
    status TEXT DEFAULT 'pending',
    createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
});

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Count pages in a PDF file using pdf-parse
 * @param {string} filePath - Path to the PDF file
 * @returns {Promise<number>} - Number of pages in the PDF
 */
async function countPDFPages(filePath) {
  try {
    // Read the PDF file
    const dataBuffer = fs.readFileSync(filePath);
    
    // Parse PDF to extract metadata
    const data = await pdfParse(dataBuffer);
    
    // Return number of pages (default to 1 if not found)
    return data.numpages || 1;
  } catch (error) {
    console.error('Error counting PDF pages:', error);
    return 1; // Fallback to 1 page on error
  }
}

// ============================================
// API ROUTES
// ============================================

/**
 * GET /api/orders
 * Retrieve all orders (for admin dashboard)
 */
router.get('/', (req, res) => {
  const query = 'SELECT * FROM orders ORDER BY createdAt DESC';
  
  db.all(query, [], (err, rows) => {
    if (err) {
      console.error('Error fetching orders:', err.message);
      return res.status(500).json({ error: 'Failed to fetch orders' });
    }
    
    // Parse the files JSON string back to array for each order
    const orders = rows.map(row => ({
      ...row,
      files: row.files ? JSON.parse(row.files) : []
    }));
    
    res.json(orders);
  });
});

/**
 * POST /api/orders
 * Create a new order with multiple PDF files
 * 
 * Expected form data:
 * - customerName: Customer's full name
 * - phone: Customer's phone number
 * - files: Multiple PDF files (array)
 * - copies: Number of copies (default: 1)
 * - binding: Whether binding is required (true/false)
 */
router.post('/', upload.array('files', 10), async (req, res) => {
  try {
    // Extract form data
    const { customerName, phone, copies, binding } = req.body;
    
    // Validate required fields
    if (!customerName || !phone) {
      return res.status(400).json({ error: 'Name and phone are required' });
    }
    
    // Check if files were uploaded
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No PDF files uploaded' });
    }
    
    console.log(`📁 Processing order with ${req.files.length} PDF file(s)`);
    
    // ============================================
    // PROCESS EACH UPLOADED PDF FILE
    // ============================================
    
    const filesArray = [];
    let totalPages = 0;
    
    // Process each uploaded file
    for (const file of req.files) {
      // Count pages in this PDF
      const pageCount = await countPDFPages(file.path);
      
      // Add to files array with metadata
      filesArray.push({
        originalName: file.originalname,
        filename: file.filename,
        path: file.path,
        pages: pageCount,
        price: pageCount * 2 // ₹2 per page
      });
      
      // Accumulate total pages
      totalPages += pageCount;
      
      console.log(`  📄 ${file.originalname}: ${pageCount} pages`);
    }
    
    // ============================================
    // CALCULATE TOTAL PRICE
    // ============================================
    
    const copiesNum = parseInt(copies) || 1;
    const bindingNum = binding === 'true' || binding === true ? 1 : 0;
    const pricePerPage = 2;
    
    // Price = (total pages × copies × ₹2) + (binding ? ₹50 : ₹0)
    const totalPrice = (totalPages * copiesNum * pricePerPage) + (bindingNum * 50);
    
    console.log(`💰 Order total: ${totalPages} pages × ${copiesNum} copies = ₹${totalPrice}${bindingNum ? ' + ₹50 binding' : ''}`);
    
    // ============================================
    // SAVE TO DATABASE
    // ============================================
    
    const orderId = Date.now().toString();
    const filesJSON = JSON.stringify(filesArray); // Convert array to JSON string
    
    const stmt = db.prepare(`
      INSERT INTO orders (id, customerName, phone, files, totalPages, totalPrice, copies, binding, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')
    `);
    
    stmt.run(
      orderId,
      customerName,
      phone,
      filesJSON,
      totalPages,
      totalPrice,
      copiesNum,
      bindingNum,
      function(err) {
        if (err) {
          console.error('Error saving order:', err.message);
          return res.status(500).json({ error: 'Failed to save order' });
        }
        
        console.log(`✅ Order saved: #${orderId}`);
        
        // Return success response
        res.json({
          success: true,
          orderId: orderId,
          message: 'Order placed successfully!',
          details: {
            files: filesArray.length,
            totalPages: totalPages,
            totalPrice: totalPrice
          }
        });
      }
    );
    
    stmt.finalize();
    
  } catch (error) {
    console.error('Error creating order:', error);
    res.status(500).json({ error: 'Failed to create order: ' + error.message });
  }
});

/**
 * GET /api/orders/:id
 * Get a single order by ID
 */
router.get('/:id', (req, res) => {
  const { id } = req.params;
  
  db.get('SELECT * FROM orders WHERE id = ?', [id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: 'Failed to fetch order' });
    }
    
    if (!row) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    // Parse files JSON string back to array
    res.json({
      ...row,
      files: row.files ? JSON.parse(row.files) : []
    });
  });
});

/**
 * PUT /api/orders/:id/status
 * Update order status
 */
router.put('/:id/status', (req, res) => {
  const { status } = req.body;
  const { id } = req.params;

  // Valid order statuses
  const validStatuses = ['pending', 'printing', 'processing', 'ready', 'completed', 'cancelled'];
  
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }

  db.run('UPDATE orders SET status = ? WHERE id = ?', [status, id], function(err) {
    if (err) {
      return res.status(500).json({ error: 'Failed to update status' });
    }
    
    if (this.changes === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    res.json({ success: true, message: 'Status updated' });
  });
});

/**
 * DELETE /api/orders/:id
 * Delete an order and its uploaded files
 */
router.delete('/:id', (req, res) => {
  const { id } = req.params;

  // First, get the order to find associated files
  db.get('SELECT files FROM orders WHERE id = ?', [id], (err, row) => {
    if (err) {
      return res.status(500).json({ error: 'Failed to fetch order' });
    }
    
    if (!row) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    // Delete uploaded files from disk
    try {
      const files = JSON.parse(row.files);
      files.forEach(file => {
        if (file.path && fs.existsSync(file.path)) {
          fs.unlinkSync(file.path);
          console.log(`🗑️ Deleted file: ${file.filename}`);
        }
      });
    } catch (parseError) {
      console.error('Error parsing files JSON:', parseError);
    }
    
    // Delete order from database
    db.run('DELETE FROM orders WHERE id = ?', [id], function(err) {
      if (err) {
        return res.status(500).json({ error: 'Failed to delete order' });
      }
      
      console.log(`🗑️ Order #${id} deleted`);
      res.json({ success: true, message: 'Order deleted' });
    });
  });
});

// Export the router
module.exports = router;

