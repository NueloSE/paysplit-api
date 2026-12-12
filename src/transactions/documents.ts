// pdfkit is a CommonJS module with no default export.
import * as PDFDocument from 'pdfkit';
import { formatNaira, koboToNairaString } from '../common/money';

// Receipt and statement files. The built-in PDF font has no naira sign,
// so amounts are written as "NGN".

type Receipt = {
  receiptNumber: string;
  reference: string;
  providerReference: string | null;
  type: string;
  description: string;
  amountKobo: bigint;
  feeKobo: bigint;
  source: string;
  destination: string;
  status: string;
  date: Date;
  isTestPayment: boolean;
};

type Statement = {
  accountName: string;
  from: Date;
  to: Date;
  openingBalanceKobo: bigint;
  totalInKobo: bigint;
  totalOutKobo: bigint;
  closingBalanceKobo: bigint;
  lines: {
    date: Date;
    reference: string;
    description: string;
    type: string;
    moneyInKobo: bigint;
    moneyOutKobo: bigint;
    balanceKobo: bigint;
  }[];
};

const lagosTime = (d: Date) =>
  d.toLocaleString('en-GB', {
    timeZone: 'Africa/Lagos',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

function toBuffer(draw: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    draw(doc);
    doc.end();
  });
}

export function receiptPdf(r: Receipt): Promise<Buffer> {
  return toBuffer((doc) => {
    doc
      .fontSize(20)
      .text('PaySplit', { continued: true })
      .fontSize(12)
      .text('  Transaction receipt');
    if (r.isTestPayment)
      doc
        .fillColor('#b45309')
        .text('Sandbox test transaction')
        .fillColor('black');
    doc.moveDown();
    doc.fontSize(24).text(formatNaira(r.amountKobo));
    doc.fontSize(11).text(r.status === 'SUCCESS' ? 'Successful' : r.status);
    doc.moveDown();

    const rows: [string, string][] = [
      ['Receipt number', r.receiptNumber],
      ['Date', lagosTime(r.date)],
      ['Type', r.type.replace(/_/g, ' ').toLowerCase()],
      ['Description', r.description],
      ['From', r.source],
      ['To', r.destination],
      ['Fee', formatNaira(r.feeKobo)],
      ['Reference', r.reference],
      ['Provider reference', r.providerReference ?? '-'],
    ];
    for (const [label, value] of rows) {
      doc.fontSize(9).fillColor('#666666').text(label);
      doc.fontSize(11).fillColor('black').text(value).moveDown(0.5);
    }
  });
}

export function statementPdf(s: Statement): Promise<Buffer> {
  return toBuffer((doc) => {
    doc.fontSize(20).text('PaySplit statement');
    doc.fontSize(11).text(s.accountName);
    doc.text(`${lagosTime(s.from)} to ${lagosTime(s.to)}`);
    doc.moveDown();
    doc.text(`Opening balance: ${formatNaira(s.openingBalanceKobo)}`);
    doc.text(`Money in: ${formatNaira(s.totalInKobo)}`);
    doc.text(`Money out: ${formatNaira(s.totalOutKobo)}`);
    doc.text(`Closing balance: ${formatNaira(s.closingBalanceKobo)}`);
    doc.moveDown();

    const cols = [50, 140, 330, 410, 490];
    const header = ['Date', 'Description', 'In', 'Out', 'Balance'];
    doc.fontSize(9).fillColor('#666666');
    header.forEach((h, i) => doc.text(h, cols[i], doc.y, { lineBreak: false }));
    doc.moveDown().fillColor('black');

    for (const line of s.lines) {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      doc.text(lagosTime(line.date), cols[0], y, { width: 85 });
      doc.text(line.description, cols[1], y, { width: 185 });
      doc.text(
        line.moneyInKobo ? koboToNairaString(line.moneyInKobo) : '',
        cols[2],
        y,
        { width: 75 },
      );
      doc.text(
        line.moneyOutKobo ? koboToNairaString(line.moneyOutKobo) : '',
        cols[3],
        y,
        { width: 75 },
      );
      doc.text(koboToNairaString(line.balanceKobo), cols[4], y, { width: 75 });
      doc.moveDown(0.6);
      doc.x = 50;
    }
    if (s.lines.length === 0) doc.text('No transactions in this period.', 50);
  });
}

export function statementCsv(s: Statement): string {
  const rows: string[][] = [
    ['Account', s.accountName],
    ['From', s.from.toISOString()],
    ['To', s.to.toISOString()],
    ['Opening balance (NGN)', koboToNairaString(s.openingBalanceKobo)],
    ['Money in (NGN)', koboToNairaString(s.totalInKobo)],
    ['Money out (NGN)', koboToNairaString(s.totalOutKobo)],
    ['Closing balance (NGN)', koboToNairaString(s.closingBalanceKobo)],
    [],
    [
      'Date',
      'Reference',
      'Description',
      'Type',
      'Money in (NGN)',
      'Money out (NGN)',
      'Balance (NGN)',
    ],
    ...s.lines.map((l) => [
      l.date.toISOString(),
      l.reference,
      l.description,
      l.type,
      l.moneyInKobo ? koboToNairaString(l.moneyInKobo) : '',
      l.moneyOutKobo ? koboToNairaString(l.moneyOutKobo) : '',
      koboToNairaString(l.balanceKobo),
    ]),
  ];
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// Quotes every cell, and stops spreadsheet apps from running a wallet name
// like "=HYPERLINK(...)" as a formula (CSV injection).
export function csvCell(value: string): string {
  const safe =
    /^[=+\-@\t\r]/.test(value) && !/^-?\d/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
