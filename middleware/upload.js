const multer = require('multer');
const path = require('path');
const fs = require('fs');

const profilesDir = path.join(__dirname, '../public/image/profiles');
if (!fs.existsSync(profilesDir)) {
  fs.mkdirSync(profilesDir, { recursive: true });
}

const privateDocsDir = path.join(__dirname, '../private_documents');
if (!fs.existsSync(privateDocsDir)) {
  fs.mkdirSync(privateDocsDir, { recursive: true });
}

// Multer storage for temporary processing or memory
const profilePhotoStorage = multer.memoryStorage();
const uploadProfilePhoto = multer({
  storage: profilePhotoStorage,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2 MB
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Choose a valid JPG, PNG, or WebP image.'));
    }
  }
});

const documentStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, privateDocsDir);
  },
  filename: (req, file, cb) => {
    // Stored as 64-character hex name matching PHP: bin2hex(random_bytes(32))
    const crypto = require('crypto');
    cb(null, crypto.randomBytes(32).toString('hex'));
  }
});

const uploadDocument = multer({
  storage: documentStorage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
  fileFilter: (req, file, cb) => {
    const allowedExtensions = [
      '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
      '.csv', '.txt', '.jpg', '.jpeg', '.png', '.gif', '.webp'
    ];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedExtensions.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Supported files: PDF, Word, Excel, PowerPoint, CSV, TXT, JPG, PNG, GIF, and WebP.'));
    }
  }
});

module.exports = {
  uploadProfilePhoto,
  uploadDocument,
  profilesDir,
  privateDocsDir
};
