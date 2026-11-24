function Knight({ amber = false }: { amber?: boolean }) {
  const light = amber ? "#ffbd43" : "#73e9ab";
  const mid = amber ? "#e99827" : "#35c68a";
  const dark = amber ? "#a76a22" : "#238d6c";
  return <g>
    <path fill={light} d="M48 48h15V33h15V19h17V10h37v9h17v12h9v24h-17V45h-17v-9h-17v9H91v9H75v9H48V55H38V42h10z" />
    <path fill={mid} d="M48 55h27v-9h16v-9h16v-9h17v9h17v9h-17v-3h-17v9H91v9H75v9H48z" />
    <path fill="#07181d" d="M110 49h27v9h34v9h17v9h17v9h9v40h-9v17h-9v9h-85v-9H94v-17h-9V92h9V75h8V59h8z" />
    <path fill={light} d="M110 58h27v9h34v9h17v9h17v9h-94v32h8v9h78v9h-86v-9h-8v-9h-9V94h9V76h7z" />
    <path fill="#10242a" d="M120 96h76v29h-9v9h-67l-9-9V96z" /><path fill="#faf6e9" d="M155 100h8v25h-8zm24 0h8v25h-8z" />
    <path fill="#07181d" d="M93 138h39v18h-17v25h-9v36H89v17H63v-9H47v-9H31v-9H18v9H8v-29h9v-9h9v-9h9v-9h17v-9h17v-9h24z" />
    <path fill={light} d="M90 147h34v9h-17v18h-9v18h-9v18H72v9H55v-9H39v-9H25v8h-8v-18h9v-9h9v-9h17v-9h17v-9h21z" />
    <path fill={dark} d="M89 178h18v31h-9v15H71v-8H56v-9h15v-9h9v-11h9z" />
    <path fill="#07181d" d="M116 145h75v9h17v18h9v40h-9v17H107v-9H97v-40h10v-26h9z" />
    <path fill={mid} d="M118 154h71v8h13v17h8v26h-8v15h-85v-9h-10v-31h10v-18h1z" />
    <path fill="#10242a" d="M130 165h54v9h9v27h-9v9h-54v-9h-9v-27h9z" />
    <path fill={light} d="M139 179h8v-8h8v7h-8v7h-7v7h7v7h8v7h-8v-7h-8v-7h-7v-7h7zm27-13h7l-11 35h-7zm14 5h8v8h8v6h7v7h-7v7h-8v7h-8v-7h8v-7h7v-7h-7v-7h-8zM100 173h17v9h8v17h-8v8h-17v-8h-9v-17h9zm92-4h16v9h8v17h-8v8h-16v-8h-8v-17h8z" />
    <path fill="#07181d" d="M110 214h97v18h-9v9h-15v8h-51v-8h-22zm-2 28h34v17h-9v10H92v-9h9v-9h7zm67 0h31v9h9v9h9v9h-41v-10h-8z" />
    <path fill={light} d="M116 217h86v9h-86zm-2 27h25v9h-9v9H99v-5h9v-8h6zm66 0h23v6h8v8h8v4h-31v-9h-8z" />
    <path fill="#07181d" d="M207 149h9v-9h9v-17h9v-17h9V89h9V73h9V58h9v-8h18v17h-9v17h-9v17h-9v17h-9v17h-9v17h-9v9h-9v9h-9z" />
    <path fill="#faf6e9" d="M216 143h9v-17h9v-17h9V92h9V76h9V59h9v-8h18v9h-9v17h-9v17h-9v17h-9v17h-9v17h-9v9h-9z" />
    <path fill="#8fa4a8" d="M224 143h9v-17h9v-17h9V92h9V76h9V60h10v17h-9v17h-9v17h-9v17h-9v17h-9v9h-9z" />
    <path fill={light} d="M201 136h10v9h9v9h9v9h9v9h-9v9h-9v-9h-9v-9h-9v-9h-9v-9h8z" />
  </g>;
}
export function DuelArtwork() {
  return <svg className="auth-art" viewBox="0 0 700 300" aria-hidden="true" focusable="false" shapeRendering="crispEdges">
    <Knight /><g transform="translate(700 0) scale(-1 1)"><Knight amber /></g>
    <path fill="#73e9ab" d="M326 25h8v-8h8v7h-8v8h-8v8h8v8h8v7h-8v-8h-8v-7h-8v-8h8zm34-12h7l-15 45h-7zm20 4h8v8h8v7h8v8h-8v7h-8v8h-8v-7h8v-8h8v-8h-8v-8h-8zM326 220h8v-8h8v7h-8v8h-8v8h8v8h8v7h-8v-8h-8v-7h-8v-8h8zm34-12h7l-15 45h-7zm20 4h8v8h8v7h8v8h-8v7h-8v8h-8v-7h8v-8h8v-8h-8v-8h-8z" />
    <path fill="#ffbd43" d="M305 119h12v13h5v15h5v-15h5v-13h12v18h-6v16h-6v15h-11v-15h-6v-16h-10zm46 0h34v8h7v12h-13v-7h-15v8h20v7h8v13h-8v8h-33v-8h-7v-11h13v6h21v-7h-20v-7h-7z" />
    <path fill="#5b839b" d="M20 275h32v-6h22v6h64v-6h40v6h64v-6h32v6h18v7H20zm70 14h70v6H90zm318-14h34v-6h33v6h64v-6h40v6h64v-6h22v6h17v7H408zm142 14h70v6h-70z" />
  </svg>;
}
