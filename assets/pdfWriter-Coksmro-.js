const A=new Uint8Array([37,226,227,207,211,10]),w=1,i=2,T=3,R=o=>i+1+o*T;function x(o){return j([o])}function j(o){if(o.length===0)throw new Error("A PDF needs at least one page.");const h=new TextEncoder,f=[],s=[];let c=0;const t=e=>{const n=typeof e=="string"?h.encode(e):e;f.push(n),c+=n.length},r=(e,n)=>{s.push(c),t(`${s.length} 0 obj
`),n?(t(`<< ${e} /Length ${n.length} >>
stream
`),t(n),t(`
endstream
endobj
`)):t(`<< ${e} >>
endobj
`)};t(`%PDF-1.4
`),t(A),r(`/Type /Catalog /Pages ${i} 0 R /ViewerPreferences << /PrintScaling /None >>`);const b=o.map((e,n)=>`${R(n)} 0 R`);r(`/Type /Pages /Kids [${b.join(" ")}] /Count ${o.length}`),o.forEach(({page:e,jpeg:n,image:a,overlay:u},E)=>{const g=e.width.toFixed(4),l=e.height.toFixed(4),P=R(E);r(`/Type /Page /Parent ${i} 0 R /MediaBox [0 0 ${g} ${l}] /Resources << /XObject << /Im0 ${P+2} 0 R >> >> /Contents ${P+1} 0 R`),r("",h.encode(`q ${g} 0 0 ${l} 0 0 cm /Im0 Do Q
${u}`)),r(`/Type /XObject /Subtype /Image /Width ${a.width} /Height ${a.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,n)});const p=c;t(`xref
0 ${s.length+1}
0000000000 65535 f 
`);for(const e of s)t(`${String(e).padStart(10,"0")} 00000 n 
`);t(`trailer
<< /Size ${s.length+1} /Root ${w} 0 R >>
startxref
${p}
%%EOF
`);const d=new Uint8Array(c);let $=0;for(const e of f)d.set(e,$),$+=e.length;return d}export{x as a,j as b};
