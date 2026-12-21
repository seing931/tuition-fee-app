/**
 * CS-DASH-01 / TUITION FEE MANAGEMENT SYSTEM
 * PARENT / GUARDIAN PORTAL - SEPARATE AUTHORIZED BACKEND
 * Deployment: Execute as Me | Who has access: Anyone (after audit)
 *
 * SECURITY SEPARATION:
 * This file DOES NOT contain any administrator functions
 * (student/class CRUD, fee generation, or receipt verification).
 *
 * REQUIRED CONFIGURATION IN SCRIPT PROPERTIES:
 * - SPREADSHEET_ID : ID of the same private Google Sheets spreadsheet
 * - DRIVE_FOLDER_ID: ID of the private Google Drive folder for receipts
 * - ACCESS_PEPPER  : The same pepper string used by Admin_Code.gs
 */

const P_SHEETS = {
  SETTINGS: 'SETTINGS',
  CLASSES: 'CLASSES',
  STUDENTS: 'STUDENTS',
  FEES: 'FEES',
  RECEIPTS: 'RECEIPTS',
  AUDIT_LOGS: 'AUDIT_LOGS'
};

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5MB

function doGet(e) {
  return HtmlService.createHtmlOutputFromFile('Parent')
    .setTitle('Parent & Guardian Portal — Tuition Fee Statement')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0');
}

function getParentDb_() {
  const ssId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');

  if (!ssId) {
    throw new Error('The system is currently under maintenance. Please contact the tuition centre.');
  }

  return SpreadsheetApp.openById(ssId);
}

/**
 * Simultaneous verification of the child's NRIC and guardian access code.
 * Does not reveal whether an NRIC exists when authentication fails.
 */
function parentAuthenticateAndFetch(nricInput, accessCodeInput) {
  const ss = getParentDb_();
  const student = verifyGuardianCredentials_(ss, nricInput, accessCodeInput);

  // Retrieve bank information from SETTINGS (never invent an account number)
  const settingsRows = getRecords_(ss, P_SHEETS.SETTINGS);
  const settings = {};

  settingsRows.forEach(r => {
    settings[r.setting_key] = r.setting_value;
  });

  // Retrieve classes for class name mapping
  const classes = getRecords_(ss, P_SHEETS.CLASSES);
  const classMap = {};

  classes.forEach(c => {
    classMap[c.class_id] = c.class_name;
  });

  // Retrieve fees belonging to this student only
  const allFees = getRecords_(ss, P_SHEETS.FEES);

  const studentFees = allFees
    .filter(f => String(f.student_id) === String(student.student_id))
    .map(f => ({
      fee_id: String(f.fee_id || ''),
      class_id: String(f.class_id || ''),
      class_name: String(classMap[f.class_id] || 'Tuition Class'),
      billing_year: Number(f.billing_year) || 0,
      billing_month: Number(f.billing_month) || 0,
      charge_amount: Number(f.charge_amount) || 0,
      verified_paid_amount: Number(f.verified_paid_amount) || 0,
      balance_amount: Number(f.balance_amount) || 0,
      pending_receipt_count: Number(f.pending_receipt_count) || 0,
      status: String(f.status || 'UNPAID')
    }))
    .sort((a, b) =>
      (b.billing_year * 100 + b.billing_month) -
      (a.billing_year * 100 + a.billing_month)
    );

  // Retrieve receipt history belonging to this student only
  const allReceipts = getRecords_(ss, P_SHEETS.RECEIPTS);
  const feeMap = {};

  studentFees.forEach(f => {
    feeMap[f.fee_id] = f;
  });

  const studentReceipts = allReceipts
    .filter(r => String(r.student_id) === String(student.student_id))
    .map(r => {
      const fee = feeMap[String(r.fee_id)] || {};

      const submittedStr = r.submitted_at instanceof Date
        ? r.submitted_at.toISOString()
        : String(r.submitted_at || '');

      const payDateStr = r.payment_date instanceof Date
        ? r.payment_date.toISOString().slice(0, 10)
        : String(r.payment_date || '');

      return {
        receipt_id: String(r.receipt_id || ''),
        fee_id: String(r.fee_id || ''),
        class_name: String(fee.class_name || '-'),
        billing_period: fee.billing_month
          ? `${fee.billing_month}/${fee.billing_year}`
          : '-',
        amount_claimed: Number(r.amount_claimed) || 0,
        payment_date: payDateStr,
        reference_no: String(r.reference_no || '-'),
        status: String(r.status || 'PENDING'),
        admin_note: String(r.admin_note || ''),
        submitted_at: submittedStr
      };
    })
    .reverse();

  return {
    student: {
      full_name: String(student.full_name || ''),
      nric_masked: maskNric_(student.nric),
      guardian_name: String(student.guardian_name || ''),
      status: String(student.status || 'ACTIVE')
    },

    bankInfo: {
      center_name: String(settings.TUITION_CENTER_NAME || 'Tuition Centre'),
      bank_name: String(settings.BANK_NAME || 'No Bank Information Configured'),
      account_no: String(settings.BANK_ACCOUNT_NO || 'Please Contact the Administrator'),
      account_name: String(settings.BANK_ACCOUNT_NAME || '-'),
      qr_file_id: String(settings.DUITNOW_QR_FILE_ID || '')
    },

    fees: studentFees,
    receipts: studentReceipts
  };
}

/**
 * Upload manual payment receipts to a private Google Drive folder.
 */
function parentSubmitReceipt(payload) {
  const ss = getParentDb_();

  // Re-verify identity for every write request (Stateless Authentication)
  const student = verifyGuardianCredentials_(
    ss,
    payload.nric,
    payload.accessCode
  );

  const feeId = String(payload.fee_id || '').trim();
  const amountClaimed = Number(payload.amount_claimed);
  const paymentDate = String(payload.payment_date || '').trim();
  const referenceNo = String(payload.reference_no || '').trim();
  const mimeType = String(payload.mime_type || '').trim();
  const fileName = String(payload.file_name || 'payment_receipt').trim();
  const base64Data = String(payload.base64_data || '');

  if (!feeId || isNaN(amountClaimed) || amountClaimed <= 0 || !paymentDate) {
    throw new Error(
      'Please complete the fee selection, enter a valid payment amount, and provide the transaction date.'
    );
  }

  // Validate file type on the server
  if (!ALLOWED_MIME_TYPES.includes(mimeType)) {
    throw new Error(
      'File format not allowed. Only JPEG, PNG, or PDF files are accepted.'
    );
  }

  if (!base64Data) {
    throw new Error('A receipt file must be uploaded.');
  }

  const decodedBytes = Utilities.base64Decode(base64Data);

  if (decodedBytes.length > MAX_FILE_BYTES) {
    throw new Error('The file size exceeds the maximum limit of 5MB.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    // Ensure that the fee record belongs to this student
    const feeSheet = ss.getSheetByName(P_SHEETS.FEES);
    const feeRowIdx = findRowByCol_(feeSheet, 1, feeId);

    if (feeRowIdx === -1) {
      throw new Error('Fee record not found.');
    }

    const feeOwnerStudentId = String(
      feeSheet.getRange(feeRowIdx, 3).getValue()
    );

    if (feeOwnerStudentId !== String(student.student_id)) {
      throw new Error('You are not authorized to access this fee record.');
    }

    // Save the file to the private Google Drive folder
    const folderId = PropertiesService
      .getScriptProperties()
      .getProperty('DRIVE_FOLDER_ID');

    if (!folderId) {
      throw new Error(
        'The receipt storage folder has not been configured by the administrator.'
      );
    }

    const folder = DriveApp.getFolderById(folderId);

    const safeFileName =
      `${student.nric}_${feeId}_${Date.now()}_${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;

    const blob = Utilities.newBlob(
      decodedBytes,
      mimeType,
      safeFileName
    );

    const driveFile = folder.createFile(blob);

    // Save the receipt with PENDING status.
    // The outstanding balance will NOT be reduced until the administrator verifies it.
    const rcpSheet = ss.getSheetByName(P_SHEETS.RECEIPTS);
    const receiptId = 'RCP-' +
      Utilities.getUuid().slice(0, 8).toUpperCase();

    const now = new Date().toISOString();

    rcpSheet.appendRow([
      receiptId,
      feeId,
      student.student_id,
      amountClaimed,
      paymentDate,
      referenceNo,
      driveFile.getId(),
      driveFile.getUrl(),
      mimeType,
      'PENDING',
      '',
      now,
      '',
      ''
    ]);

    // Update pending_receipt_count and fee status to PENDING_VERIFICATION.
    // Note: verified_paid_amount and balance_amount remain UNCHANGED.
    const curPending =
      Number(feeSheet.getRange(feeRowIdx, 10).getValue()) || 0;

    const curStatus =
      String(feeSheet.getRange(feeRowIdx, 11).getValue());

    const nextStatus =
      curStatus === 'PAID' ? 'PAID' : 'PENDING_VERIFICATION';

    feeSheet.getRange(feeRowIdx, 10, 1, 3).setValues([[
      curPending + 1,
      nextStatus,
      now
    ]]);

    // Record the audit log
    const auditSheet = ss.getSheetByName(P_SHEETS.AUDIT_LOGS);

    if (auditSheet) {
      auditSheet.appendRow([
        'LOG-' + Utilities.getUuid().slice(0, 8).toUpperCase(),
        now,
        'PARENT',
        student.student_id,
        'SUBMIT_RECEIPT',
        receiptId,
        `Receipt submitted: RM${amountClaimed.toFixed(2)} for ${feeId}`
      ]);
    }

    return {
      success: true,
      message: 'Receipt submitted successfully. It is now pending administrator verification.'
    };

  } finally {
    lock.releaseLock();
  }
}

/**
 * Cryptographic authentication with rate limiting to prevent brute-force attacks.
 */
function verifyGuardianCredentials_(ss, nricInput, accessCodeInput) {
  const nric = String(nricInput || '').replace(/[^0-9]/g, '');
  const rawCode = String(accessCodeInput || '').trim().toUpperCase();

  // Use a consistent error message so external users cannot determine whether an NRIC exists
  const genericError =
    'Authentication failed. Please ensure that your child\'s NRIC and Guardian Access Code are correct.';

  if (nric.length !== 12 || rawCode.length < 4) {
    throw new Error(genericError);
  }

  // Check failed login attempts using CacheService
  const cache = CacheService.getScriptCache();
  const attemptKey = 'auth_fail_' + nric;
  const failCount = Number(cache.get(attemptKey) || 0);

  if (failCount >= 5) {
    throw new Error(
      'Too many failed attempts. Please try again after 15 minutes.'
    );
  }

  const students = getRecords_(ss, P_SHEETS.STUDENTS);

  const matchedStudent = students.find(
    s => String(s.nric) === nric && s.status === 'ACTIVE'
  );

  const computedHash = computeGuardianHash_(nric, rawCode);

  if (
    !matchedStudent ||
    !constantTimeEquals_(
      String(matchedStudent.access_code_hash),
      computedHash
    )
  ) {
    cache.put(
      attemptKey,
      String(failCount + 1),
      900
    ); // Block access for 15 minutes after 5 failed attempts

    throw new Error(genericError);
  }

  // Reset the failed attempt counter after successful authentication
  cache.remove(attemptKey);

  return matchedStudent;
}

function computeGuardianHash_(nric, rawCode) {
  const pepper = PropertiesService
    .getScriptProperties()
    .getProperty('ACCESS_PEPPER');

  if (!pepper) {
    throw new Error('Server security configuration is incomplete.');
  }

  const input = `${nric}:${rawCode}:${pepper}`;

  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    input,
    Utilities.Charset.UTF_8
  );

  return digest
    .map(b => ('0' + ((b < 0 ? b + 256 : b).toString(16))).slice(-2))
    .join('');
}

function constantTimeEquals_(a, b) {
  if (a.length !== b.length) return false;

  let diff = 0;

  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return diff === 0;
}

function maskNric_(nric) {
  const s = String(nric || '');

  if (s.length !== 12) return '************';

  return s.slice(0, 6) + '-**-' + s.slice(8);
}

function getRecords_(ss, sheetName) {
  const sheet = ss.getSheetByName(sheetName);

  if (!sheet || sheet.getLastRow() <= 1) return [];

  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const out = [];

  for (let i = 1; i < data.length; i++) {
    const rowObj = {};

    for (let j = 0; j < headers.length; j++) {
      rowObj[headers[j]] = data[i][j];
    }

    out.push(rowObj);
  }

  return out;
}

function findRowByCol_(sheet, colIndex, targetVal) {
  const lastRow = sheet.getLastRow();

  if (lastRow <= 1) return -1;

  const vals = sheet.getRange(
    2,
    colIndex,
    lastRow - 1,
    1
  ).getValues();

  for (let i = 0; i < vals.length; i++) {
    if (String(vals[i][0]) === String(targetVal)) {
      return i + 2;
    }
  }

  return -1;
}