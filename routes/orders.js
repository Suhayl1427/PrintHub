const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const pdfParse = require('pdf-parse');
const Order = require('../models/Order');

// ============================================
// MULTER CONFIGURATION FOR FILE UPLOADS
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

const fileFilter = (req, file, cb) => {
  const allowedTypes = ['application/pdf'];
  const ext = path.extname(file.originalname).toLowerCase();
  
  if (allowedTypes.includes(file.mimetype) || ext === '.pdf') {
    cb(null, true);
  } else {
    cb(new Error('Only PDF files are allowed!'), false);
  }
};

const upload = multer({
  storage: storage,
  limits: { 
    fileSize: 50 * 1024 * 1024 // 50MB limit
  },
  fileFilter: fileFilter
});

// ============================================
// HELPER FUNCTIONS
// ============================================

async function countPDFPages(filePath) {
  try {
    const dataBuffer = fs.readFileSync(filePath);
    const data = await pdfParse(dataBuffer);
    return data.numpages || 1;
  } catch (error) {
    console.error('Error counting PDF pages:', error);
    return 1;
  }
}

// ============================================
// API ROUTES
// ============================================

/**
 * GET /api/orders
 * Retrieve all orders (for admin dashboard)
 */
router.get('/', async (req, res) => {
  try {
    const orders = await Order.find().sort({ createdAt: -1 });
    res.json(orders);
  } catch (err) {
    console.error('Error fetching orders:', err.message);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

/**
 * POST /api/orders
 * Create a new order with PDF file
 */
router.post('/', upload.single('file'), async (req, res) => {
  try {
    const { customerName, phone, pages, copies } = req.body;
    
    if (!customerName || !phone) {
      return res.status(400).json({ error: 'Name and phone are required' });
    }
    
    let fileUrl = '';
    let pageCount = parseInt(pages) || 1;
    
    // Handle file upload if present
    if (req.file) {
      fileUrl = req.file.path;
      // If pages not provided, count them from PDF
      if (!pages) {
        pageCount = await countPDFPages(req.file.path);
      }
      console.log(`📁 File uploaded: ${req.file.originalname} (${pageCount} pages)`);
    }
    
    const copiesNum = parseInt(copies) || 1;
    const pricePerPage = 2;
    const totalPrice = pageCount * copiesNum * pricePerPage;
    
    const order = new Order({
      customerName,
      phone,
      fileUrl,
      pages: pageCount,
      copies: copiesNum,
      status: 'Pending'
    });
    
    await order.save();
    
    console.log(`✅ Order saved: #${order._id} - ${customerName} (₹${totalPrice})`);
    
    res.json({
      success: true,
      orderId: order._id.toString(),
      message: 'Order placed successfully!',
      details: {
        pages: pageCount,
        copies: copiesNum,
        totalPrice
      }
    });
    
  } catch (error) {
    console.error('Error creating order:', error);
    res.status(500).json({ error: 'Failed to create order: ' + error.message });
  }
});

/**
 * GET /api/orders/:id
 * Get a single order by ID
 */
router.get('/:id', async (req, res) => {
  try {
    // Check if it's a valid MongoDB ObjectId
    if (!req.params.id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).json({ error: 'Invalid order ID format' });
    }
    
    const order = await Order.findById(req.params.id);
    
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    res.json(order);
  } catch (err) {
    console.error('Error fetching order:', err.message);
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

/**
 * PUT /api/orders/:id/status
 * Update order status
 */
router.put('/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    const { id } = req.params;

    // Validate status
    const validStatuses = ['Pending', 'printing', 'processing', 'ready', 'completed', 'cancelled'];
    
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status. Valid statuses: ' + validStatuses.join(', ') });
    }

    // Check if valid MongoDB ObjectId
    if (!id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).json({ error: 'Invalid order ID format' });
    }

    const order = await Order.findByIdAndUpdate(
      id,
      { status },
      { new: true }
    );
    
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    console.log(`📝 Order #${id} status updated to: ${status}`);
    res.json({ success: true, message: 'Status updated', order });
  } catch (err) {
    console.error('Error updating status:', err.message);
    res.status(500).json({ error: 'Failed to update status' });
  }
});

/**
 * DELETE /api/orders/:id
 * Delete an order and its uploaded files
 */
router.delete('/:id', async (req, res) => {
  try {
    // Check if valid MongoDB ObjectId
    if (!req.params.id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).json({ error: 'Invalid order ID format' });
    }
    
    const order = await Order.findById(req.params.id);
    
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    // Delete uploaded file from disk if exists
    try {
      if (order.fileUrl && fs.existsSync(order.fileUrl)) {
        fs.unlinkSync(order.fileUrl);
        console.log(`🗑️ Deleted file: ${order.fileUrl}`);
      }
    } catch (fileError) {
      console.error('Error deleting file:', fileError);
    }
    
    // Delete order from database
    await Order.findByIdAndDelete(req.params.id);
    
    console.log(`🗑️ Order #${req.params.id} deleted`);
    res.json({ success: true, message: 'Order deleted' });
  } catch (err) {
    console.error('Error deleting order:', err.message);
    res.status(500).json({ error: 'Failed to delete order' });
  }
});

// ============================================
// EXPORT ROUTER
// ============================================

module.exports = router;

