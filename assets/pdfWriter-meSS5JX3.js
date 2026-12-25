const y=new Uint8Array([37,226,227,207,211,10]),A=1,$=2,T=3,b=e=>$+1+e*T;function B(e,s){const[r,c,i,n]=[s.x,e.height-s.y-s.height,s.x+s.width,e.height-s.y].map(h=>h.toFixed(4));return`/TrimBox [${r} ${c} ${i} ${n}] /BleedBox [0 0 ${e.width.toFixed(4)} ${e.height.toFixed(4)}] `}function j(e){return F([e])}function F(e){if(e.length===0)throw new Error("A PDF needs at least one page.");const s=new TextEncoder,r=[],c=[];let i=0;const n=t=>{const o=typeof t=="string"?s.encode(t):t;r.push(o),i+=o.length},h=(t,o)=>{c.push(i),n(`${c.length} 0 obj
`),o?(n(`<< ${t} /Length ${o.length} >>
stream
`),n(o),n(`
endstream
endobj
`)):n(`<< ${t} >>
endobj
`)};n(`%PDF-1.4
`),n(y),h(`/Type /Catalog /Pages ${$} 0 R /ViewerPreferences << /PrintScaling /None >>`);const u=e.map((t,o)=>`${b(o)} 0 R`);h(`/Type /Pages /Kids [${u.join(" ")}] /Count ${e.length}`),e.forEach(({page:t,jpeg:o,image:g,overlay:p,trim:l},w)=>{const a=t.width.toFixed(4),x=t.height.toFixed(4),P=b(w),E=l?B(t,l):"";h(`/Type /Page /Parent ${$} 0 R /MediaBox [0 0 ${a} ${x}] ${E}/Resources << /XObject << /Im0 ${P+2} 0 R >> >> /Contents ${P+1} 0 R`),h("",s.encode(`q ${a} 0 0 ${x} 0 0 cm /Im0 Do Q
${p}`)),h(`/Type /XObject /Subtype /Image /Width ${g.width} /Height ${g.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,o)});const R=i;n(`xref
0 ${c.length+1}
0000000000 65535 f 
`);for(const t of c)n(`${String(t).padStart(10,"0")} 00000 n 
`);n(`trailer
<< /Size ${c.length+1} /Root ${A} 0 R >>
startxref
${R}
%%EOF
`);const d=new Uint8Array(i);let f=0;for(const t of r)d.set(t,f),f+=t.length;return d}export{j as a,F as b};
