const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { dbAll, dbOne, dbRun, getConnection } = require('../config/db');
const { requireAuth, audit } = require('../middleware/auth');
const { uploadDocument, privateDocsDir } = require('../middleware/upload');

// Document database: system_admin, director, record_officer, data_analysis, team_leader
router.use(['/database', '/database.php'], requireAuth(['system_admin', 'director', 'record_officer', 'data_analysis', 'team_leader']));

// GET /database and /database.php
router.get(['/database', '/database.php'], async (req, res) => {
  const user = req.user;
  const storageDir = privateDocsDir;

  // 1. File Download or Inline View
  if (req.query.file) {
    const documentId = parseInt(req.query.file, 10);
    if (!documentId || documentId < 1) {
      return res.status(404).send('Document not found.');
    }

    try {
      const doc = await dbOne(
        `SELECT original_file_name, stored_file_name, mime_type, file_size
         FROM tims_documents WHERE document_id = ?`,
        [documentId]
      );

      if (!doc || !/^[a-f0-9]{64}$/i.test(doc.stored_file_name)) {
        return res.status(404).send('Document not found.');
      }

      const filePath = path.join(storageDir, doc.stored_file_name);
      if (!fs.existsSync(filePath)) {
        return res.status(404).send('The stored document is unavailable.');
      }

      const inline = req.query.view !== undefined;
      const canInline = inline && (doc.mime_type.startsWith('image/') || doc.mime_type === 'application/pdf');
      const safeName = doc.original_file_name.replace(/[\r\n"\\']/g, '_');

      res.setHeader('Content-Type', doc.mime_type);
      res.setHeader(
        'Content-Disposition',
        `${canInline ? 'inline' : 'attachment'}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(doc.original_file_name)}`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');

      await audit(user.user_id, canInline ? 'view_document' : 'download_document', 'documents', documentId, doc.original_file_name);
      return res.sendFile(filePath);
    } catch (err) {
      console.error('Document download error:', err);
      return res.status(500).send('Error downloading document.');
    }
  }

  // 2. Document Search & List Page
  const search = (req.query.q || '').trim();
  let documents = [];

  try {
    if (search !== '') {
      const pattern = `%${search}%`;
      documents = await dbAll(
        `SELECT d.document_id, d.document_name, d.document_year, d.comment, d.original_file_name,
                d.mime_type, d.file_size, d.created_at, u.full_name AS owner_name
         FROM tims_documents d
         JOIN users u ON u.user_id = d.entered_by
         WHERE d.document_name LIKE ? OR CAST(d.document_year AS CHAR) LIKE ? OR d.comment LIKE ?
            OR d.original_file_name LIKE ? OR u.full_name LIKE ?
         ORDER BY d.document_year DESC, d.created_at DESC LIMIT 300`,
        [pattern, pattern, pattern, pattern, pattern]
      );
    } else {
      documents = await dbAll(
        `SELECT d.document_id, d.document_name, d.document_year, d.comment, d.original_file_name,
                d.mime_type, d.file_size, d.created_at, u.full_name AS owner_name
         FROM tims_documents d
         JOIN users u ON u.user_id = d.entered_by
         ORDER BY d.document_year DESC, d.created_at DESC LIMIT 300`
      );
    }
  } catch (err) {
    console.error('Document list query error:', err);
  }

  const flash = req.session.documents_flash || null;
  delete req.session.documents_flash;

  res.render('database', {
    user,
    fullName: user.full_name,
    flash,
    csrf: req.session.documents_csrf,
    maxFileSize: 20 * 1024 * 1024,
    search,
    documents
  });
});

// POST /database and /database.php
router.post(['/database', '/database.php'], (req, res, next) => {
  uploadDocument.single('document')(req, res, (err) => {
    if (err) {
      req.session.documents_flash = { type: 'danger', message: err.message };
      return res.redirect('/database');
    }
    next();
  });
}, async (req, res) => {
  const user = req.user;
  const csrf = req.body.csrf || '';
  if (csrf !== req.session.documents_csrf) {
    req.session.documents_flash = { type: 'danger', message: 'Security check failed. Reload the page and try again.' };
    return res.redirect('/database');
  }

  // 1. Delete Document (admin only)
  if (req.body.action === 'delete_document') {
    if (user.role !== 'system_admin') {
      return res.status(403).send('Only the System Admin can delete stored documents.');
    }
    const documentId = parseInt(req.body.document_id, 10);
    if (!documentId || documentId < 1) {
      req.session.documents_flash = { type: 'danger', message: 'Select a valid document.' };
      return res.redirect('/database');
    }

    const conn = await getConnection();
    let storedFileName = null;
    let deletedDocName = '';
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query('SELECT document_name, stored_file_name FROM tims_documents WHERE document_id = ? FOR UPDATE', [documentId]);
      if (!rows.length) {
        throw new Error('The selected document no longer exists.');
      }
      deletedDocName = rows[0].document_name || '';
      storedFileName = rows[0].stored_file_name;
      await conn.query('DELETE FROM tims_documents WHERE document_id = ?', [documentId]);
      await conn.commit();

      if (storedFileName && /^[a-f0-9]{64}$/i.test(storedFileName)) {
        const filePath = path.join(privateDocsDir, storedFileName);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      }
      await audit(user.user_id, 'delete_document', 'documents', documentId, deletedDocName);
      req.session.documents_flash = { type: 'success', message: 'Document deleted.' };
    } catch (err) {
      await conn.rollback();
      console.error('Delete document error:', err);
      req.session.documents_flash = { type: 'danger', message: err.message || 'The document could not be deleted.' };
    } finally {
      conn.release();
    }

    const returnSearch = (req.body.q || '').trim();
    return res.redirect(`/database${returnSearch ? '?q=' + encodeURIComponent(returnSearch) : ''}`);
  }

  // 2. Upload Document
  const name = (req.body.document_name || '').trim();
  const year = parseInt(req.body.document_year, 10);
  const comment = (req.body.comment || '').trim();

  if (name.length < 2 || name.length > 200) {
    if (req.file) fs.unlinkSync(req.file.path);
    req.session.documents_flash = { type: 'danger', message: 'Document name must be 2 to 200 characters.' };
    return res.redirect('/database');
  }
  if (!year || year < 1900 || year > 2150) {
    if (req.file) fs.unlinkSync(req.file.path);
    req.session.documents_flash = { type: 'danger', message: 'Enter a valid document year between 1900 and 2150.' };
    return res.redirect('/database');
  }
  if (comment.length > 1000) {
    if (req.file) fs.unlinkSync(req.file.path);
    req.session.documents_flash = { type: 'danger', message: 'Comment must be 1,000 characters or fewer.' };
    return res.redirect('/database');
  }
  if (!req.file) {
    req.session.documents_flash = { type: 'danger', message: 'Choose a document to upload.' };
    return res.redirect('/database');
  }

  const originalName = path.basename(req.file.originalname);
  const storedName = req.file.filename;
  const mimeType = req.file.mimetype || 'application/octet-stream';
  const fileSize = req.file.size;

  try {
    const insertRes = await dbRun(
      `INSERT INTO tims_documents
       (document_name, document_year, comment, original_file_name, stored_file_name, mime_type, file_size, entered_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [name, year, comment, originalName, storedName, mimeType, fileSize, user.user_id]
    );
    await audit(user.user_id, 'upload_document', 'documents', insertRes.insertId, name);
    req.session.documents_flash = { type: 'success', message: 'Document stored successfully.' };
  } catch (err) {
    console.error('Save document error:', err);
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    req.session.documents_flash = { type: 'danger', message: 'The document could not be saved. Please try again.' };
  }

  return res.redirect('/database');
});

module.exports = router;
