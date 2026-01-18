# MongoDB Migration Plan - TODO

## Phase 1: Package Dependencies
- [x] Analyze current dependencies
- [x] Remove better-sqlite3 from package.json
- [x] Remove sqlite3 from package.json

## Phase 2: Create Order Model
- [x] Create models/Order.js with Mongoose schema
  - customerName (String)
  - phone (String)
  - fileUrl (String)
  - pages (Number)
  - copies (Number)
  - status (String, default: "Pending")
  - createdAt (Date, default: Date.now)

## Phase 3: Update Routes
- [x] Update routes/orders.js
  - Import Order from models/Order.js
  - Remove inline mongoose schema
  - Keep all existing routes working

## Phase 4: Update Server
- [x] Update server.js
  - Use process.env.MONGO_URI
  - Add proper async connection handling
  - Wait for DB connection before starting server
  - Import Order from models for admin stats

## Phase 5: Final Verification
- [x] Verify all files are updated
- [x] MongoDB migration complete!

