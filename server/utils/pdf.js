import PDFDocument from 'pdfkit';

const GREEN = '#1f7a4d', INK = '#1b2430', MUTED = '#5b6672';
const fmt = (d) => (d ? new Date(d).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '-');

export function buildInspectionPdf({ complaint: c, restaurant: r, officer: o, inspection: i }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Inspection Report ${c.complaintId}`, Author: 'SafeBite 2.0' } });
    const chunks = [];
    doc.on('data', (d) => chunks.push(d)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);

    doc.rect(0, 0, doc.page.width, 78).fill(GREEN);
    doc.fillColor('#fff').fontSize(20).font('Helvetica-Bold').text('SafeBite Inspection Report', 50, 28);
    doc.fontSize(10).font('Helvetica').text('Academic demonstration platform - not an official government document', 50, 54);
    doc.fillColor(INK).moveDown(3);

    const section = (title) => { doc.moveDown(0.8).font('Helvetica-Bold').fontSize(12).fillColor(GREEN).text(title.toUpperCase()); doc.moveTo(50, doc.y + 2).lineTo(545, doc.y + 2).strokeColor('#d5ddd8').stroke(); doc.moveDown(0.5).fillColor(INK); };
    const row = (k, val) => { doc.font('Helvetica-Bold').fontSize(10).fillColor(MUTED).text(k, { continued: true, width: 495 }).font('Helvetica').fillColor(INK).text(`  ${val ?? '-'}`); };
    const block = (t) => doc.font('Helvetica').fontSize(10.5).fillColor(INK).text(t || '-', { align: 'left', width: 495 });

    doc.y = 100;
    section('Complaint');
    row('Complaint ID:', c.complaintId); row('Category:', c.category); row('Priority:', `P${c.priority}${c.urgency === 'Emergency' ? ' (Emergency)' : ''}`);
    row('Submitted:', fmt(c.createdAt)); row('Final status:', c.status);
    section('Restaurant');
    row('Name:', r?.name); row('Prefix:', r?.prefix); row('Address:', [r?.address, r?.city].filter(Boolean).join(', ') || '-'); row('Contact:', [r?.contactEmail, r?.phone].filter(Boolean).join(' / ') || '-');
    section('Inspecting officer');
    row('Name:', o?.name); row('Officer code:', o?.officerCode); row('Zone:', o?.zone); row('Email:', o?.email);
    section('Inspection');
    row('Inspection date:', fmt(i.inspectionDate)); row('Result:', i.result);
    doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10).fillColor(MUTED).text('Findings'); block(i.findings);
    section('Corrective actions');
    doc.font('Helvetica-Bold').fontSize(10).fillColor(MUTED).text('Officer recommendations'); block(i.recommendations);
    doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10).fillColor(MUTED).text('Restaurant response / corrective action'); block([c.restaurantResponse, c.correctiveAction].filter(Boolean).join('\n\n'));
    if (c.resolutionNote) { doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10).fillColor(MUTED).text('Resolution note'); block(c.resolutionNote); }
    section('Final status');
    doc.font('Helvetica-Bold').fontSize(13).fillColor(INK).text(c.status);
    doc.moveDown(2).font('Helvetica').fontSize(8).fillColor(MUTED).text(`Generated ${fmt(new Date())} by SafeBite 2.0`, { align: 'center', width: 495 });
    doc.end();
  });
}
