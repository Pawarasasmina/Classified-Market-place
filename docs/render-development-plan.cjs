const fs = require('node:fs');
const path = require('node:path');
const PDFDocument = require('../apps/api/node_modules/pdfkit');
const base = path.join(__dirname, 'Marketplace_Development_Plan_2026-12-16');
const markdown = fs.readFileSync(`${base}.md`, 'utf8');
const plain = s => s.replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1');
const lines = markdown.split(/\r?\n/);
const blocks = [];
for (let i = 0; i < lines.length;) {
  const line = lines[i].trim();
  if (!line) { i++; continue; }
  if (line.startsWith('|')) {
    const rows = [];
    while (i < lines.length && lines[i].trim().startsWith('|')) {
      const cells = lines[i++].trim().slice(1, -1).split('|').map(x => plain(x.trim()));
      if (!cells.every(c => /^:?-+:?$/.test(c))) rows.push(cells);
    }
    blocks.push({kind: 'table', rows}); continue;
  }
  const heading = line.match(/^(#{1,3}) (.*)$/);
  if (heading) { blocks.push({kind: 'heading', level: heading[1].length, text: plain(heading[2])}); i++; continue; }
  if (/^(- |\d+\. )/.test(line)) { blocks.push({kind: 'bullet', text: plain(line)}); i++; continue; }
  const para = [line]; i++;
  while (i < lines.length && lines[i].trim() && !/^(#|\||- |\d+\. )/.test(lines[i].trim())) para.push(lines[i++].trim());
  blocks.push({kind:'paragraph', text: plain(para.join(' '))});
}

async function pdf() {
  const doc = new PDFDocument({size:'A4', margins:{top:61,bottom:59,left:49,right:49}, bufferPages:true, info:{Title:'Classified Marketplace — Two-developer development plan',Author:'Project engineering review',Subject:'Remaining gaps, ownership and release plan — 16 December 2026'}});
  const out = fs.createWriteStream(`${base}.pdf`); doc.pipe(out);
  doc.registerFont('Body','C:/Windows/Fonts/segoeui.ttf');
  doc.registerFont('Bold','C:/Windows/Fonts/segoeuib.ttf');
  const W=doc.page.width-98, bottom=doc.page.height-63;
  const ink='#203344', teal='#087f80', muted='#5b6b78';
  let bodyPage=false;
  function newPage(){doc.addPage();doc.y=67;bodyPage=true;}
  function ensure(h){if(doc.y+h>bottom)newPage();}
  function text(t,size=10,font='Body',color=ink,options={}) {
    doc.font(font).fontSize(size).fillColor(color);
    const h=doc.heightOfString(t,{width:W,lineGap:3,...options}); ensure(h+8);
    doc.text(t,49,doc.y,{width:W,lineGap:3,...options});doc.y+=8;
  }
  doc.rect(0,0,doc.page.width,14).fill(teal);
  doc.font('Bold').fontSize(11).fillColor(teal).text('ENGINEERING DELIVERY PLAN',49,76);
  doc.font('Bold').fontSize(35).fillColor(ink).text('Classified\nMarketplace',49,133,{width:W,lineGap:4});
  doc.font('Body').fontSize(19).fillColor(muted).text('Remaining gaps and a practical\nplan for two developers',49,255,{width:W,lineGap:5});
  doc.roundedRect(49,365,W,132,9).fill('#edf6f5');
  doc.font('Bold').fontSize(13).fillColor(teal).text('WEB PILOT FIRST',66,384);
  doc.font('Body').fontSize(11).fillColor(ink).text('Finish and verify the existing marketplace, then deliver discovery, mobile parity, revenue and advanced trust features.',66,412,{width:W-34,lineGap:5});
  doc.font('Body').fontSize(10).fillColor(muted).text('Reviewed: 16 December 2026\nBranch: nethmi-dev-new  |  Commit: f3b2e9a\nIncludes: 56 work packages, two-person assignments, estimates, release gates, all 39 meeting items and all 24 original sprints.',49,549,{width:W,lineGap:6});
  doc.font('Body').fontSize(9).fillColor(muted).text('Planning estimates are not delivery commitments. Current implementation evidence and fresh local checks are distinguished from historical handover claims.',49,698,{width:W,lineGap:3});
  newPage();
  text('Reading guide',23,'Bold',teal);
  text('Use sections 2–6 to restart delivery. Sections 7–11 cover new scope and sequencing. Sections 12–15 provide traceability and completion gates.');
  for(const b of blocks.filter(x=>x.kind==='heading' && x.level===2 && /^\d+\./.test(x.text)))text(b.text,11,'Body',ink);
  text('Task notation',13,'Bold',teal);
  text('F = finish/repair; N = new build; V = verify. D1 = API/data/platform lead; D2 = web/mobile lead. Estimates are total team person-days. P0 blocks the pilot; P1 is required unless the owner accepts a scope exception.');
  let started=false;
  for(let bi=0;bi<blocks.length;bi++) {
    const b=blocks[bi];
    if(b.kind==='heading' && b.level===1)continue;
    if(b.kind==='heading' && b.level===2 && !/^\d+\./.test(b.text))continue;
    if(b.kind==='heading' && b.level===2) {
      newPage(); started=true;
      text(b.text,21,'Bold',teal);continue;
    }
    if(!started)continue;
    if(b.kind==='heading') {
      ensure(105);text(b.text,12,'Bold',ink);continue;
    }
    if(b.kind==='table') {
      const n=b.rows[0].length;
      const fractions=n===3?[.22,.45,.33]:n===4?[.14,.30,.27,.29]:Array(n).fill(1/n);
      // Wide narrative columns improve readability in scope/quality tables.
      if(n===3 && b.rows[0][0]==='Check'){fractions[0]=.25;fractions[1]=.25;fractions[2]=.5;}
      if(n===3 && b.rows[0][0]==='Item'){fractions[0]=.07;fractions[1]=.66;fractions[2]=.27;}
      if(n===4 && b.rows[0][0]==='Sprint'){fractions[0]=.15;fractions[1]=.30;fractions[2]=.30;fractions[3]=.25;}
      const widths=fractions.map(v=>v*W);
      function row(cells,head,ri) {
        doc.font(head?'Bold':'Body').fontSize(8.7);
        const height=Math.max(...cells.map((c,j)=>doc.heightOfString(c,{width:widths[j]-13,lineGap:2})))+15;
        let x=49;const y=doc.y;
        doc.rect(x,y,W,height).fill(head?'#dbeeed':ri%2===0?'#f3f6f8':'#ffffff');
        for(let j=0;j<n;j++){doc.font(head?'Bold':'Body').fontSize(8.7).fillColor(ink).text(cells[j]??'',x+6,y+7,{width:widths[j]-13,lineGap:2});x+=widths[j];}
        doc.moveTo(49,y+height).lineTo(49+W,y+height).strokeColor('#dce3e8').lineWidth(.4).stroke();doc.y=y+height;
      }
      const header=b.rows[0];
      ensure(100);row(header,true,0);
      for(let i=1;i<b.rows.length;i++) {
        doc.font('Body').fontSize(8.7);
        const h=Math.max(...b.rows[i].map((c,j)=>doc.heightOfString(c,{width:widths[j]-13,lineGap:2})))+15;
        if(doc.y+h>bottom){newPage();row(header,true,0);}
        row(b.rows[i],false,i);
      }
      doc.y+=13;continue;
    }
    text(b.text,b.kind==='bullet'?9.8:10,'Body',ink,b.kind==='bullet'?{indent:0}:{});
  }
  const {count}=doc.bufferedPageRange();
  for(let i=0;i<count;i++) {
    doc.switchToPage(i);
    doc.save();
    const oldMargins=doc.page.margins;doc.page.margins={...oldMargins,bottom:0};
    if(i>0){doc.font('Bold').fontSize(8).fillColor(teal).text('CLASSIFIED MARKETPLACE',49,27,{width:W/2,lineBreak:false});doc.font('Body').fontSize(8).fillColor(muted).text('DEVELOPMENT PLAN  /  16 DEC 2026',49+W/2,27,{width:W/2,align:'right',lineBreak:false});doc.moveTo(49,45).lineTo(49+W,45).strokeColor('#dce3e8').lineWidth(.6).stroke();}
    doc.font('Body').fontSize(8).fillColor(muted).text('Internal planning  •  baseline f3b2e9a',49,doc.page.height-35,{width:W-65,lineBreak:false});
    doc.text(`${i+1} / ${count}`,49+W-60,doc.page.height-35,{width:60,align:'right',lineBreak:false});
    doc.page.margins=oldMargins;doc.restore();
  }
  doc.end();
  await new Promise((resolve,reject)=>{out.on('finish',resolve);out.on('error',reject);});
  return count;
}

const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function paragraph(s,style='Normal') {return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t xml:space="preserve">${esc(s)}</w:t></w:r></w:p>`;}
function word() {
  const xml=[];
  for(const b of blocks) {
    if(b.kind==='heading')xml.push(paragraph(b.text,b.level===1?'Title':b.level===2?'Heading1':'Heading2'));
    else if(b.kind==='table') {
      const n=b.rows[0].length;const widths=Array(n).fill(Math.floor(9360/n));
      xml.push('<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders><w:bottom w:val="single" w:sz="4" w:color="DCE3E8"/><w:insideH w:val="single" w:sz="4" w:color="DCE3E8"/></w:tblBorders><w:tblCellMar><w:top w:w="75" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="75" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>'+widths.map(w=>`<w:gridCol w:w="${w}"/>`).join('')+'</w:tblGrid>');
      b.rows.forEach((r,i)=>{xml.push('<w:tr><w:trPr><w:cantSplit/>'+(i===0?'<w:tblHeader/>':'')+'</w:trPr>');r.forEach((c,j)=>xml.push(`<w:tc><w:tcPr><w:tcW w:w="${widths[j]}" w:type="dxa"/>${i===0?'<w:shd w:fill="DBEEED"/>':''}</w:tcPr>${paragraph(c,i===0?'TableHeader':'TableText')}</w:tc>`));xml.push('</w:tr>');});xml.push('</w:tbl>');
    } else xml.push(paragraph(b.text));
  }
  const files={
    '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>',
    '_rels/.rels':'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/_rels/document.xml.rels':'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>',
    'word/document.xml':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>'+xml.join('')+'<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:bottom="1000" w:left="1273" w:right="1273" w:header="500" w:footer="500"/></w:sectPr></w:body></w:document>',
    'word/styles.xml':'<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="21"/><w:color w:val="203344"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="280" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="200"/></w:pPr><w:rPr><w:b/><w:sz w:val="54"/><w:color w:val="087F80"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:keepNext/><w:outlineLvl w:val="0"/><w:spacing w:before="300" w:after="180"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="087F80"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:keepNext/><w:outlineLvl w:val="1"/><w:spacing w:before="220" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="25"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table text"/><w:pPr><w:spacing w:after="50" w:line="230" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="18"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="TableHeader"><w:name w:val="Table header"/><w:basedOn w:val="TableText"/><w:rPr><w:b/><w:sz w:val="18"/></w:rPr></w:style></w:styles>',
    'word/footer1.xml':'<?xml version="1.0" encoding="UTF-8"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:sz w:val="16"/><w:color w:val="5B6B78"/></w:rPr><w:t>Classified Marketplace | 16 Dec 2026 | </w:t></w:r><w:fldSimple w:instr="PAGE"/></w:p></w:ftr>'
  };
  const crcTable=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
  function crc(buf){let v=0xffffffff;for(const b of buf)v=crcTable[(v^b)&255]^(v>>>8);return (v^0xffffffff)>>>0;}
  const chunks=[],central=[];let offset=0;
  for(const [name,data]of Object.entries(files)){
    const n=Buffer.from(name),d=Buffer.from(data),checksum=crc(d),h=Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50,0);h.writeUInt16LE(20,4);h.writeUInt32LE(checksum,14);h.writeUInt32LE(d.length,18);h.writeUInt32LE(d.length,22);h.writeUInt16LE(n.length,26);
    chunks.push(h,n,d);
    const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(checksum,16);c.writeUInt32LE(d.length,20);c.writeUInt32LE(d.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);central.push(c,n);offset+=h.length+n.length+d.length;
  }
  const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(Object.keys(files).length,8);end.writeUInt16LE(Object.keys(files).length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
  fs.writeFileSync(`${base}.docx`,Buffer.concat([...chunks,cd,end]));
}
word();pdf().then(pages=>console.log(JSON.stringify({pages,pdf:`${base}.pdf`,docx:`${base}.docx`,words:markdown.split(/\s+/).length}))).catch(e=>{console.error(e);process.exitCode=1;});
