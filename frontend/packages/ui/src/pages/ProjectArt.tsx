import {useId} from 'react';

// Each illustration has its own paint servers, even with multiple scenes on screen.
export function ProjectArt({kind}:{kind:'cloud'|'companion'|'seal'}) {
  const uid=useId().replace(/:/g,'');
  const paint=(name:string)=>'url(#'+uid+name+')';
  const face=paint('face'),edge=paint('edge'),glass=paint('glass'),dark=paint('dark');
  return <div className={'project-art project-art-'+kind} aria-hidden="true">
    <svg viewBox="0 0 480 320" fill="none">
      <defs>
        <linearGradient id={uid+'face'} x1="0" y1="0" x2=".95" y2=".6">
          <stop stopColor="#fff5ff"/><stop offset=".38" stopColor="#d8caff"/><stop offset=".72" stopColor="#8666ee"/><stop offset="1" stopColor="#493996"/>
        </linearGradient>
        <linearGradient id={uid+'edge'} x2=".95" y2=".25">
          <stop stopColor="#8760ff"/><stop offset=".46" stopColor="#5136ad"/><stop offset="1" stopColor="#2b205a"/>
        </linearGradient>
        <linearGradient id={uid+'glass'} x1=".2" y1="0" x2=".8" y2="1">
          <stop stopColor="#fdf1ff"/><stop offset=".38" stopColor="#acdeff"/><stop offset=".52" stopColor="#b48bfe"/><stop offset="1" stopColor="#7d51ec"/>
        </linearGradient>
        <linearGradient id={uid+'dark'} x1=".2" y1="0" x2=".8" y2="1">
          <stop stopColor="#453e87"/><stop offset=".42" stopColor="#261d52"/><stop offset="1" stopColor="#110d20"/>
        </linearGradient>
        <radialGradient id={uid+'glow'}>
          <stop stopColor="#b095ff" stopOpacity=".66"/><stop offset="1" stopColor="#9069ff" stopOpacity="0"/>
        </radialGradient>
      </defs>
      <ellipse cx="240" cy="170" rx="200" ry="155" fill={paint('glow')}/>
      <g stroke="currentColor" opacity=".42">
        <ellipse cx="240" cy="170" rx="205" ry="66" transform="rotate(-17 240 170)"/>
        <ellipse cx="240" cy="170" rx="222" ry="79" transform="rotate(-17 240 170)" strokeDasharray="1 9" strokeWidth="2"/>
      </g>
      <g className="art-glints" fill="currentColor">
        {[[94,95,1],[142,237,.6],[353,75,.7],[406,202,.84],[370,246,.41],[156,48,.46],[63,188,.42]].map(([x,y,k])=>
          <path key={x} transform={'translate('+x+' '+y+') scale('+k+')'} d="M0-15Q1-1 12 0Q1 1 0 15Q-1 1-12 0Q-1-1 0-15Z"/>)}
      </g>
      <ellipse cx="240" cy="280" rx="109" ry="14" fill={paint('glow')}/>
      <g className="art-float">
        {kind==='cloud'&&<>
          {[81,41,0].map(y=><g key={y} transform={'translate(0 '+y+')'}>
            <path d="M126 109V130Q125 138 136 144L224 189Q240 197 256 189L344 144Q354 138 354 130V109Z" fill={edge} stroke="#b899ff"/>
            <path d="M135 100 225 56Q240 49 255 56L345 100Q365 109 345 118L255 163Q240 170 225 163L135 118Q115 109 135 100Z" fill={y?dark:face} stroke="#ebe4ff" strokeWidth="1.5"/>
            <path d="M146 137 192 160" stroke="#92fffb" strokeWidth="4" strokeLinecap="round"/>
            {[0,9,18].map(x=><circle key={x} cx={309+x} cy={150-x*.5} r="2.4" fill="#ffd7fb"/>)}
          </g>)}
          <path d="M240 67Q245 100 308 109Q246 115 240 151Q234 115 172 109Q235 100 240 67Z" fill={edge}/>
          <path d="M240 92 254 109 240 126 226 109Z" fill={glass}/>
        </>}
        {kind==='companion'&&<>
          <path d="M167 146Q150 113 140 51Q145 37 200 86M280 86Q335 37 340 51Q330 113 313 146" fill={face} stroke="#e9ddff" strokeWidth="3" strokeLinejoin="round"/>
          <path d="M166 107 151 64 190 96M314 107 329 64 290 96" fill={edge}/>
          <rect x="114" y="126" width="252" height="70" rx="28" fill={edge} stroke="#afaaff" strokeWidth="3"/>
          <path d="M135 156C135 87 188 73 240 73S345 87 345 156 287 245 240 245 135 224 135 156Z" fill={face} stroke="#efe6ff" strokeWidth="2"/>
          <rect x="154" y="116" width="172" height="101" rx="50" fill={dark} stroke="#7060bf" strokeWidth="4"/>
          <path d="M182 135Q193 126 216 126" stroke="#fff" opacity=".35" strokeWidth="5" strokeLinecap="round"/>
          {[198,282].map(x=><rect key={x} x={x-7} y="148" width="14" height="32" rx="7" fill="#a5ffff" className="art-blink"/>)}
          <path d="M227 181Q240 194 253 181" stroke="#ffe7ff" strokeWidth="4" strokeLinecap="round"/>
          <path d="M240 234 258 251 240 274 222 251Z" fill={glass} stroke="#fff" strokeWidth="1.5"/>
        </>}
        {kind==='seal'&&<>
          <circle cx="240" cy="160" r="141" stroke="currentColor" strokeOpacity=".6"/>
          <circle cx="240" cy="160" r="131" stroke="currentColor" strokeWidth="6" strokeDasharray="1 6" opacity=".65"/>
          <circle cx="240" cy="160" r="116" fill={edge} stroke={face} strokeWidth="8"/>
          <circle cx="240" cy="160" r="104" fill={dark} stroke="#bc99ff"/>
          <path d="M240 92V221M175 130Q205 128 240 112Q275 128 305 130M210 222H270" stroke={face} strokeWidth="7" strokeLinecap="round"/>
          {[180,300].map(x=><g key={x} transform={'translate('+x+' 129)'}>
            <path d="M-25 46 0 0 25 46" stroke="#d7bbff" strokeWidth="2.4"/>
            <path d="M-28 45A29 24 0 0 0 28 45Z" fill={glass} stroke="#fbebff"/>
          </g>)}
          <path d="M240 73 256 98 240 122 224 98Z" fill={glass} stroke="#fff" strokeWidth="2"/>
          <path d="M240 73 240 122 224 98Z" fill="#e1d9ff"/>
        </>}
      </g>
    </svg>
  </div>;
}
