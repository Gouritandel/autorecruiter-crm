import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import PDFDocument from 'pdfkit';

export function rupeesToPaise(amountRupees) {
    return Math.max(0, Math.round(Number(amountRupees) * 100));
}

export function paiseToRupees(amountPaise) {
    return Number(amountPaise || 0) / 100;
}

export function calculateWithdrawalDeductions(grossRupees, tdsPercent, platformFeePercent) {
    const grossAmountPaise = rupeesToPaise(grossRupees);
    const tdsAmountPaise = Math.round(grossAmountPaise * (Math.max(0, Number(tdsPercent) || 0) / 100));
    const platformFee = Math.max(0, Math.round(grossAmountPaise * (Math.max(0, Number(platformFeePercent) || 0) / 100)));
    return {
        grossAmountPaise,
        tdsAmountPaise,
        platformFeePaise: platformFee,
        netAmountPaise: Math.max(0, grossAmountPaise - tdsAmountPaise - platformFee),
    };
}

export function ledgerHash(previousHash, entry) {
    return crypto.createHash('sha256').update(`${previousHash || ''}:${JSON.stringify(entry)}`).digest('hex');
}

function transporter() {
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
    return nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
}

export async function sendWithdrawalEmail({ to, subject, text, html, attachments = [] }) {
    const mail = transporter();
    if (!mail) return { skipped: true };
    await mail.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to,
        subject,
        text,
        html,
        attachments,
    });
    return { skipped: false };
}

function amountInIndianWords(amountPaise) {
    const ones = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const underThousand = (value) => {
        const words = [];
        if (value >= 100) {
            words.push(`${ones[Math.floor(value / 100)]} Hundred`);
            value %= 100;
        }
        if (value >= 20) {
            words.push(`${tens[Math.floor(value / 10)]}${value % 10 ? ` ${ones[value % 10]}` : ''}`);
        } else if (value > 0) {
            words.push(ones[value]);
        }
        return words.join(' ');
    };
    let rupees = Math.floor(Number(amountPaise || 0) / 100);
    const paise = Math.round(Number(amountPaise || 0) % 100);
    const groups = [
        [10000000, 'Crore'],
        [100000, 'Lakh'],
        [1000, 'Thousand'],
        [1, ''],
    ];
    const words = [];
    for (const [divisor, label] of groups) {
        const value = Math.floor(rupees / divisor);
        if (value > 0) {
            words.push(`${underThousand(value)}${label ? ` ${label}` : ''}`);
            rupees %= divisor;
        }
    }
    const amountWords = words.join(' ') || 'Zero';
    const paiseWords = paise ? ` and ${underThousand(paise)} Paise` : '';
    return `Indian Rupees ${amountWords}${paiseWords} Only`;
}

export async function createWithdrawalPdf({ request, recruiter, breakdown, status = 'Submitted', receipt = false, invoice = false, candidates = [] }) {
    const directory = path.resolve(process.cwd(), 'server', 'uploads', 'payout-documents');
    fs.mkdirSync(directory, { recursive: true });
    const suffix = receipt ? 'receipt' : invoice ? 'invoice' : 'statement';
    const fileName = `${suffix}-${request.id}.pdf`;
    const filePath = path.join(directory, fileName);
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const output = fs.createWriteStream(filePath);
    doc.pipe(output);
    const pageLeft = doc.page.margins.left;
    const pageRight = doc.page.width - doc.page.margins.right;
    const contentWidth = pageRight - pageLeft;
    const invoiceNumber = request.invoice_number || (invoice ? `NT-IN-${request.id}` : receipt ? `NT-RC-${request.id}` : `NT-ST-${request.id}`);
    const paymentId = request.payout_id || request.payment_id || request.transaction_reference || '-';
    const documentDate = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
    const documentTitle = receipt ? 'PAYMENT RECEIPT' : invoice ? 'WITHDRAWAL INVOICE' : 'WITHDRAWAL STATEMENT';
    const recruiterName = recruiter.full_name || recruiter.name || request.requester_name || 'Recruiter';
    const amount = (paise) => paiseToRupees(paise).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const companyDetails = [
        process.env.COMPANY_ADDRESS,
        process.env.COMPANY_WEBSITE,
        process.env.COMPANY_GSTIN ? `GSTIN: ${process.env.COMPANY_GSTIN}` : '',
        process.env.COMPANY_PHONE ? `Phone: ${process.env.COMPANY_PHONE}` : '',
        process.env.COMPANY_EMAIL ? `Email: ${process.env.COMPANY_EMAIL}` : '',
    ].filter(Boolean);
    const sectionBar = (x, y, width, title) => {
        doc.rect(x, y, width, 19).fill('#e8eaed');
        doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(9).text(title, x + 7, y + 5, { width: width - 14 });
    };
    const metadataCell = (label, value, x, y, width) => {
        doc.fillColor('#596579').font('Helvetica').fontSize(8.5).text(label, x + 7, y + 5, { width: width * 0.37 - 12 });
        doc.fillColor('#202b3a').font('Helvetica-Bold').text(String(value || '-'), x + width * 0.38, y + 5, { width: width * 0.62 - 8 });
    };

    doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(17)
        .text(process.env.COMPANY_NAME || 'NEURO TRANSFORMERS', pageLeft + 7, 42, { width: contentWidth * 0.62 });
    doc.fillColor('#303945').font('Helvetica').fontSize(8.2)
        .text(companyDetails.join('\n') || 'Recruitment Portal', pageLeft + 7, 64, { width: contentWidth * 0.62, lineGap: 1.5 });
    doc.fillColor('#202b3a').font('Helvetica').fontSize(21)
        .text(documentTitle, pageLeft + contentWidth * 0.62, 88, { width: contentWidth * 0.38 - 7, align: 'right' });
    doc.fillColor('#626b75').fontSize(7.5)
        .text('FINANCIAL DOCUMENT - NOT A GST TAX INVOICE', pageLeft + contentWidth * 0.62, 114, { width: contentWidth * 0.38 - 7, align: 'right' });
    doc.moveTo(pageLeft, 129).lineTo(pageRight, 129).strokeColor('#9299a1').lineWidth(0.8).stroke();

    const metadataY = 130;
    const metadataHeight = 71;
    const halfWidth = contentWidth / 2;
    const metadataRows = [
        ['Invoice / Document No', invoiceNumber, 'Place of Supply', process.env.COMPANY_PLACE_OF_SUPPLY || '-'],
        ['Invoice Date', documentDate, 'Payment Status', status],
        ['Terms', receipt ? 'Paid' : 'After approval', 'Due Date', '-'],
    ];
    doc.rect(pageLeft, metadataY, contentWidth, metadataHeight).strokeColor('#9299a1').lineWidth(0.7).stroke();
    doc.moveTo(pageLeft + halfWidth, metadataY).lineTo(pageLeft + halfWidth, metadataY + metadataHeight).stroke();
    metadataRows.forEach((row, index) => {
        const y = metadataY + index * 23;
        metadataCell(row[0], row[1], pageLeft, y, halfWidth);
        metadataCell(row[2], row[3], pageLeft + halfWidth, y, halfWidth);
    });

    const partiesY = metadataY + metadataHeight;
    const partyWidth = contentWidth / 2;
    const partiesHeight = 89;
    doc.rect(pageLeft, partiesY, contentWidth, partiesHeight).strokeColor('#9299a1').lineWidth(0.7).stroke();
    doc.moveTo(pageLeft + partyWidth, partiesY).lineTo(pageLeft + partyWidth, partiesY + partiesHeight).stroke();
    sectionBar(pageLeft, partiesY, partyWidth, 'Bill To');
    sectionBar(pageLeft + partyWidth, partiesY, partyWidth, 'Ship To / Payout Destination');
    doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(10)
        .text(recruiterName, pageLeft + 8, partiesY + 27, { width: partyWidth - 16 });
    doc.fillColor('#303945').font('Helvetica').fontSize(8.3)
        .text(`Recruiter ID: ${recruiter.id || request.recruiter_id || '-'}\nEmail: ${recruiter.email || request.recruiter_email || '-'}\nPAN: ${request.requester_pan_number || recruiter.pan_number || '-'}`, pageLeft + 8, partiesY + 42, { width: partyWidth - 16, lineGap: 2 });
    const candidateDetails = candidates.length
        ? candidates.map((candidate) => `${candidate.full_name} (${candidate.id})`).join(', ')
        : 'Recruiter incentive withdrawal';
    const bankAccount = String(request.requester_bank_account_number || '');
    const payoutDestination = request.requester_upi_id
        ? `UPI: ${request.requester_upi_id}`
        : `${request.requester_bank_name || '-'}\nAccount ending ${bankAccount ? bankAccount.slice(-4) : '-'} | IFSC: ${request.requester_bank_ifsc || '-'}`;
    doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(9.5)
        .text(request.requester_upi_id ? 'UPI Payout' : 'Bank Transfer', pageLeft + partyWidth + 8, partiesY + 28);
    doc.fillColor('#303945').font('Helvetica').fontSize(8.3)
        .text(`${payoutDestination}\nPayment ID: ${paymentId}`, pageLeft + partyWidth + 8, partiesY + 43, { width: partyWidth - 16, lineGap: 3 });

    const tableY = partiesY + partiesHeight;
    const headerHeight = 38;
    const itemHeight = 58;
    doc.rect(pageLeft, tableY, contentWidth, headerHeight).fill('#e8eaed');
    doc.rect(pageLeft, tableY, contentWidth, headerHeight + itemHeight).strokeColor('#9299a1').lineWidth(0.7).stroke();
    const columns = [22, 126, 56, 30, 58, 32, 55, 34, 55, contentWidth - 468];
    const columnStarts = [];
    let cursorX = pageLeft;
    columns.forEach((width) => {
        columnStarts.push(cursorX);
        cursorX += width;
    });
    const plainHeaders = [
        [0, 'Sl.\nNo'],
        [1, 'Item & Description'],
        [2, 'Ref.'],
        [3, 'Qty'],
        [4, 'Rate'],
        [9, 'Amount'],
    ];
    plainHeaders.forEach(([index, label]) => {
        doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(7.5)
            .text(label, columnStarts[index] + 3, tableY + 11, { width: columns[index] - 6, height: headerHeight - 14, align: index >= 4 ? 'right' : 'left' });
    });
    const groupHeader = (startIndex, title, percentIndex, amountIndex) => {
        const x = columnStarts[startIndex];
        const width = columns[startIndex] + columns[startIndex + 1];
        doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(7.5)
            .text(title, x + 2, tableY + 4, { width: width - 4, align: 'center' })
            .fontSize(6.7)
            .text('%', columnStarts[percentIndex] + 2, tableY + 23, { width: columns[percentIndex] - 4, align: 'center' })
            .text('Amt', columnStarts[amountIndex] + 2, tableY + 23, { width: columns[amountIndex] - 4, align: 'right' });
    };
    groupHeader(5, 'TDS', 5, 6);
    groupHeader(7, 'Platform Fee', 7, 8);
    doc.moveTo(pageLeft, tableY + 20).lineTo(pageRight, tableY + 20).strokeColor('#aab0b7').lineWidth(0.5).stroke();
    const rowValues = [
        '1',
        `Salary\n${candidateDetails}`,
        request.id,
        '1.00',
        amount(breakdown.grossAmountPaise),
        `${Number(request.tds_percent || 2)}%`,
        amount(breakdown.tdsAmountPaise),
        `${Number(request.platform_fee_percent || 0.02)}%`,
        amount(breakdown.platformFeePaise),
        amount(breakdown.grossAmountPaise),
    ];
    cursorX = pageLeft;
    rowValues.forEach((value, index) => {
        doc.fillColor('#202b3a').font('Helvetica').fontSize(index === 1 ? 7.2 : 7.1)
            .text(String(value), cursorX + 3, tableY + headerHeight + 7, { width: columns[index] - 6, height: itemHeight - 10, align: index >= 4 ? 'right' : 'left' });
        cursorX += columns[index];
    });
    cursorX = pageLeft;
    columns.slice(0, -1).forEach((width) => {
        cursorX += width;
        doc.moveTo(cursorX, tableY).lineTo(cursorX, tableY + headerHeight + itemHeight).strokeColor('#aab0b7').lineWidth(0.5).stroke();
    });
    doc.moveTo(pageLeft, tableY + headerHeight).lineTo(pageRight, tableY + headerHeight).strokeColor('#aab0b7').lineWidth(0.5).stroke();

    const totalY = tableY + headerHeight + itemHeight;
    const totalHeight = 160;
    const notesWidth = contentWidth * 0.58;
    doc.rect(pageLeft, totalY, contentWidth, totalHeight).strokeColor('#9299a1').lineWidth(0.7).stroke();
    doc.moveTo(pageLeft + notesWidth, totalY).lineTo(pageLeft + notesWidth, totalY + totalHeight).stroke();
    doc.fillColor('#303945').font('Helvetica').fontSize(8).text('Total In Words', pageLeft + 8, totalY + 8);
    doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(9)
        .text(amountInIndianWords(breakdown.netAmountPaise), pageLeft + 8, totalY + 23, { width: notesWidth - 16 });
    doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(8.5).text('Notes', pageLeft + 8, totalY + 53);
    doc.fillColor('#303945').font('Helvetica').fontSize(7.8)
        .text([
            `Withdrawal Request ID: ${request.id}`,
            `Payment ID: ${paymentId}`,
            `Transaction Reference: ${request.transaction_reference || '-'}`,
            `UTR: ${request.utr || '-'}`,
            `Payment Date: ${request.paid_at ? new Date(request.paid_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '-'}`,
        ].join('\n'), pageLeft + 8, totalY + 68, { width: notesWidth - 16, lineGap: 2 });
    const totalLabelX = pageLeft + notesWidth + 8;
    const summaryWidth = contentWidth - notesWidth;
    const totalValueX = totalLabelX + summaryWidth * 0.60;
    const summaryLabelWidth = summaryWidth * 0.60 - 8;
    const summaryValueWidth = summaryWidth * 0.40 - 16;
    const totalRows = [
        ['Sub Total', amount(breakdown.grossAmountPaise)],
        [`TDS (${Number(request.tds_percent || 2)}%)`, `- ${amount(breakdown.tdsAmountPaise)}`],
        [`Platform Fee (${Number(request.platform_fee_percent || 0.02)}%)`, `- ${amount(breakdown.platformFeePaise)}`],
    ];
    totalRows.forEach(([label, value], index) => {
        const rowY = totalY + 10 + index * 17;
        doc.fillColor('#596579').font('Helvetica').fontSize(8).text(label, totalLabelX, rowY, { width: summaryLabelWidth });
        doc.fillColor('#202b3a').font('Helvetica').fontSize(8).text(value, totalValueX, rowY, { width: summaryValueWidth, align: 'right' });
    });
    const totalBarY = totalY + 66;
    doc.moveTo(pageLeft + notesWidth, totalBarY).lineTo(pageRight, totalBarY).strokeColor('#9299a1').lineWidth(0.6).stroke();
    doc.rect(pageLeft + notesWidth, totalBarY, contentWidth - notesWidth, 23).fill('#f0f1f3');
    doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(9.5)
        .text('TOTAL / NET PAYABLE', totalLabelX, totalBarY + 7, { width: summaryLabelWidth })
        .text(`INR ${amount(breakdown.netAmountPaise)}`, totalValueX, totalBarY + 7, { width: summaryValueWidth, align: 'right' });
    doc.moveTo(pageLeft + notesWidth, totalY + 128).lineTo(pageRight, totalY + 128).strokeColor('#c2c7cc').lineWidth(0.5).stroke();
    doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(8)
        .text('Authorized Signature', pageLeft + notesWidth + 8, totalY + 141, { width: contentWidth - notesWidth - 16, align: 'center' });
    doc.fillColor('#596579').font('Helvetica').fontSize(7.5)
        .text('This is a financial withdrawal document, not a GST tax invoice. TDS and platform fee are deductions, not GST.', pageLeft, totalY + totalHeight + 9, { width: contentWidth });
    if (process.env.TECH_SUPPORT_EMAIL) {
        doc.fillColor('#202b3a').font('Helvetica-Bold').fontSize(8)
            .text(`Contact: ${process.env.TECH_SUPPORT_EMAIL}`, pageLeft, totalY + totalHeight + 24, { width: contentWidth });
    }
    doc.end();
    await new Promise((resolve, reject) => {
        output.once('finish', resolve);
        output.once('error', reject);
    });
    return filePath;
}

export function razorpayClient() {
    const keyId = process.env.RAZORPAYX_KEY_ID;
    const keySecret = process.env.RAZORPAYX_KEY_SECRET;
    if (!keyId || !keySecret) return null;
    const mode = String(process.env.RAZORPAYX_MODE || 'test').toLowerCase();
    if (mode === 'test' && !keyId.startsWith('rzp_test_')) {
        throw new Error('RazorpayX is in test mode but the configured key is not a test key');
    }
    if (mode === 'live' && process.env.ALLOW_LIVE_PAYOUTS !== 'true') {
        throw new Error('Live RazorpayX payouts require ALLOW_LIVE_PAYOUTS=true');
    }
    if (!['test', 'live'].includes(mode)) throw new Error('RAZORPAYX_MODE must be test or live');
    return { keyId, keySecret };
}

export async function initiateRazorpayPayout({ request, recruiter, netAmountPaise }) {
    const credentials = razorpayClient();
    if (!credentials) return { skipped: true, reason: 'RazorpayX test credentials are not configured' };
    if (!recruiter.razorpay_fund_account_id) return { skipped: true, reason: 'Recruiter payout fund account is not verified' };
    const idempotencyKey = request.idempotency_key || `payout-${request.id}`;
    if (!process.env.RAZORPAYX_ACCOUNT_NUMBER) {
        throw new Error('RAZORPAYX_ACCOUNT_NUMBER is required to initiate a payout');
    }
    const response = await fetch('https://api.razorpay.com/v1/payouts', {
        method: 'POST',
        headers: {
            Authorization: `Basic ${Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString('base64')}`,
            'Content-Type': 'application/json',
            'X-Payout-Idempotency': idempotencyKey,
        },
        body: JSON.stringify({
        account_number: process.env.RAZORPAYX_ACCOUNT_NUMBER,
        fund_account_id: recruiter.razorpay_fund_account_id,
        amount: netAmountPaise,
        currency: 'INR',
        mode: recruiter.payout_method === 'upi' ? 'UPI' : 'IMPS',
        purpose: 'payout',
        queue_if_low_balance: false,
        reference_id: request.id,
        narration: `NT withdrawal ${request.id}`,
        }),
    });
    const payout = await response.json().catch(() => ({}));
    if (!response.ok) {
        const message = payout.error?.description || payout.error?.reason || `RazorpayX returned HTTP ${response.status}`;
        throw new Error(message);
    }
    return { skipped: false, payout };
}
