const mongoose = require('mongoose');

/**
 * Order Schema for MongoDB with Mongoose
 * Used for storing print orders in the database
 */
const orderSchema = new mongoose.Schema({
  customerName: {
    type: String,
    required: true,
    trim: true
  },
  phone: {
    type: String,
    required: true,
    trim: true
  },
  fileUrl: {
    type: String,
    default: ''
  },
  pages: {
    type: Number,
    default: 0
  },
  copies: {
    type: Number,
    default: 1
  },
  status: {
    type: String,
    enum: ['Pending', 'printing', 'processing', 'ready', 'completed', 'cancelled'],
    default: 'Pending'
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Create index for faster queries
orderSchema.index({ createdAt: -1 });
orderSchema.index({ status: 1 });

// Create and export the Order model
const Order = mongoose.model('Order', orderSchema);

module.exports = Order;

