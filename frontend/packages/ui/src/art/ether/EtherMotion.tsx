import {useId} from 'react';
import './ether-motion.css';

// Each sticker is drawn locally. Only the stock UUID travels through the chat.
// A unique gradient namespace keeps repeated instances independent in history.
const ink='#302550', cream='#fffaf3', mint='#77f7db', gold='#ffce61';

function Spark({x,y,size=1,color=gold}:{x:number;y:number;size?:number;color?:string}){
  return <g transform={`translate(${x} ${y}) scale(${size})`}>
    <path className="em-spark" d="M0 -12Q2 -2 9 0Q2 1 0 12Q-2 2 -9 0Q-2 -2 0 -12Z" strokeWidth="2.4" fill={color}/>
  </g>;
}

function Pupil({x}:{x:number}){
  return <g transform={`translate(${x} 74)`} stroke="none">
    <ellipse rx="7.5" ry="10" fill={ink}/>
    <path fill="#927afa" d="M-5 4Q0 7 5 4Q2 12 -4 7Z"/>
    <circle cx="-2.5" cy="-4" r="3" fill="white"/><circle cx="3" cy="3" r="1.7" fill={mint}/>
  </g>;
}

function Headphones(){
  return <>
    <path d="M36 77C21 -2 159 -2 144 77" stroke={ink} strokeWidth="12" fill="none"/>
    <path d="M36 77C21 -2 159 -2 144 77" stroke="#9583ff" strokeWidth="6" fill="none"/>
    <path d="M52 34Q70 19 96 20" fill="none" stroke="#efe7ff" strokeWidth="2"/>
    {[1,-1].map(side=><g key={side} transform={`translate(${side===1?0:180}) scale(${side} 1) rotate(-8 38 79)`}>
      <rect x="27" y="61" width="21" height="34" rx="8" fill="#8061e1"/>
      <rect x="24" y="65" width="16" height="26" rx="7" fill={mint}/>
      <path d="M30 71V81" stroke="white" strokeWidth="3" fill="none"/>
    </g>)}
  </>;
}

type Variant='dance'|'listen'|'perch'|'cheer';
export function EtherMotion({variant,label}:{variant:Variant;label?:string}){
  const key=useId();
  const fur=`url(#${key}-fur)`, bib=`url(#${key}-bib)`;
  const dance=variant==='dance', listen=variant==='listen', perch=variant==='perch', cheer=variant==='cheer';
  return <svg className={`sticker-image ether-motion em-${variant}`} viewBox="0 0 180 180" width="136" height="136"
    aria-hidden={label?undefined:true} role={label?'img':undefined} aria-label={label} focusable="false"
    stroke={ink} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" fill={cream}>
    <defs>
      <linearGradient id={key+'-fur'} x2=".15" y2="1">
        <stop stopColor="#fffefa"/><stop offset=".64" stopColor="#fff9f4"/><stop offset="1" stopColor="#d2c4fa"/>
      </linearGradient>
      <linearGradient id={key+'-bib'} x2=".2" y2="1">
        <stop stopColor="#b99bff"/><stop offset="1" stopColor="#694acd"/>
      </linearGradient>
    </defs>
    {perch?<g>
      <rect x="12" y="128" width="156" height="27" rx="9" fill={bib}/>
      <path d="M18 135H161" stroke="#ebdbff" strokeWidth="2"/>
      {[25,36,47].map((x,i)=><circle key={x} cx={x} cy="144" r="3.5" fill={[mint,gold,cream][i]} stroke="none"/>)}
    </g>:<ellipse cx="92" cy="162" rx="46" ry="6" opacity=".34" fill="#8a6fd9" stroke="none"/>}
    <g className="em-body">
      <g className="em-tail">
        <path d="M111 132Q139 143 149 122Q158 101 142 106" strokeWidth="21" fill="none"/>
        <path d="M111 132Q139 143 149 122Q158 101 142 106" stroke="#c6a9ff" strokeWidth="14" fill="none"/>
        <path d="M145 106Q157 104 150 119" stroke={cream} strokeWidth="13" fill="none"/>
      </g>
      {!perch&&<g fill={fur}>
        <path d={dance||cheer?'M74 119C56 112 39 124 47 136Q56 145 76 139Z':'M67 125Q49 153 67 156Q83 158 85 134Z'}/>
        <path d={cheer?'M104 121Q131 111 135 126Q141 142 111 141Z':'M94 133Q96 160 116 153Q125 145 110 123Z'}/>
      </g>}
      <path d="M92 88C53 82 48 129 63 139Q85 154 115 140C131 132 122 90 92 88Z" fill={fur}/>
      {perch&&[1,-1].map(s=><g key={s} transform={`translate(${s===1?0:180}) scale(${s} 1)`}>
        <g className={s===1?'em-leg':'em-leg-alt'}>
          <path d="M62 128Q54 169 73 163Q86 160 82 132" fill={fur}/>
          <path d="M65 154L65 159M72 155V161" fill="none" strokeWidth="2.2"/>
        </g>
      </g>)}
      <path d="M65 105Q59 127 36 130Q39 123 37 118Q54 113 55 101" fill={bib}/>
      <path d="M59 96C52 108 79 116 94 118Q130 109 121 98Z" fill={bib}/>
      <circle cx="93" cy="119" r="8" fill={gold} strokeWidth="2.3"/>
      <path d="M90 119H96M93 120V126" strokeWidth="2" fill="none"/>
      <g className="em-head">
        <g transform={listen?'rotate(-11 91 89)':dance?'rotate(6 90 89)':undefined}>
          <path d="M45 56Q38 33 47 18Q54 10 76 36Q88 32 102 36Q126 10 133 20Q142 37 134 57Q147 73 137 83L143 88Q137 92 132 93Q118 107 88 106Q53 106 45 93L36 89L42 83Q33 74 45 56Z" fill={fur}/>
          <path d="M50 49Q47 37 51 27Q58 29 67 40M114 40Q122 28 129 28Q132 38 129 49" stroke="none" fill="#f3a1c8"/>
          <path d="M74 38Q85 33 106 39Q106 46 99 49L96 44Q94 55 87 56L84 45Q76 49 74 38Z" stroke="none" fill="#c6acff"/>
          <g stroke="none" fill="#fa9db9">
            <ellipse cx="56" cy="84" rx="7" ry="4"/><ellipse cx="124" cy="84" rx="7" ry="4"/>
          </g>
          <g className="em-eyes">
            {listen||perch?<><Pupil x={68}/><Pupil x={112}/></>:
              <path d={cheer?'M60 76Q67 60 76 75M104 75Q112 60 120 76':'M60 71Q68 84 76 71M104 71Q112 84 120 71'} strokeWidth="4.5" fill="none"/>}
          </g>
          {cheer?<path d="M79 82Q92 85 101 82Q99 98 90 98Q82 98 79 82Z" fill="#fb83a5"/>:
            <path d="M82 84Q85 90 90 84Q95 90 98 84" fill="none" strokeWidth="3"/>}
          <path d="M88 79L92 79L90 81Z" strokeWidth="2"/>
          {dance?<Headphones/>:<Spark x={122} y={52} size={.74} color={mint}/>}
        </g>
      </g>
      {[1,-1].map(s=><g key={s} transform={`translate(${s===1?0:180}) scale(${s} 1)`}>
        {listen&&s===1?<path d="M73 122Q66 96 51 89C45 77 25 86 31 98Q36 107 48 106Q48 126 62 130" fill={fur}/>:
          <path className={cheer||dance?'em-wave':''} d={cheer||dance&&s===-1?'M63 108Q44 103 34 88C23 75 13 96 24 106Q41 127 62 125':perch?'M55 108C44 120 46 138 59 136Q73 135 71 117':'M55 111Q35 125 46 137Q58 144 72 120'} fill={fur}/>}
      </g>)}
    </g>
    {dance&&<g className="em-note" fill={mint}>
      <path d="M15 42L12 21L31 12L35 35Q36 42 27 43C15 44 20 30 29 33L27 23L19 27L22 44Q21 52 13 52C3 52 5 39 15 42Z" strokeWidth="2.7"/>
    </g>}
    {listen&&<path className="em-ring" d="M19 54Q26 59 25 68M13 44Q33 50 34 68" fill="none" strokeWidth="5" stroke={mint}/>}
    {cheer&&<>
      <Spark x={23} y={56} color={mint}/><Spark x={47} y={146} size={.7}/>
      <path className="em-note" d="M74 24Q89 15 85 8Q94 17 102 14" strokeWidth="5" fill="none" stroke={gold}/>
    </>}
    {perch&&<Spark x={25} y={97} size={.85} color={mint}/>}
    <Spark x={155} y={47} size={1.16}/><Spark x={165} y={70} size={.68} color={mint}/>
  </svg>;
}
