// Original, deterministic, three-page PDF with built-in text. No production
// study content or third-party document is required for browser tests.
export function documentFixture({scanned=false}={}) {
  const texts=[
    "Gradient descent adjusts parameters to reduce a loss function.",
    "Autograd records tensor operations and computes gradients.",
    "Validation data measures generalization on unseen examples.",
  ];
  const entries=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for(let i=0;i<texts.length;i++){
    const stream=scanned?"0.95 g 20 20 555 802 re f 0.1 g 40 700 400 12 re f":"BT /F1 20 Tf 48 730 Td ("+texts[i]+") Tj ET";
    entries.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "+(scanned?"595 842":"800 792")+"] /Resources << /Font << /F1 3 0 R >> >> /Contents "+(5+i*2)+" 0 R >>");
    entries.push("<< /Length "+Buffer.byteLength(stream)+" >>\nstream\n"+stream+"\nendstream");
  }
  let body="%PDF-1.4\n", offsets=[];
  entries.forEach((entry,i)=>{offsets.push(Buffer.byteLength(body));body+=(i+1)+" 0 obj\n"+entry+"\nendobj\n";});
  const start=Buffer.byteLength(body);
  body+="xref\n0 "+(entries.length+1)+"\n0000000000 65535 f \n"+offsets.map(offset=>String(offset).padStart(10,"0")+" 00000 n \n").join("")+
    "trailer\n<< /Size "+(entries.length+1)+" /Root 1 0 R >>\nstartxref\n"+start+"\n%%EOF\n";
  return Buffer.from(body,"ascii");
}
