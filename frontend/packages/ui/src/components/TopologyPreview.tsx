import type {CSSProperties} from 'react';
import {Link} from 'react-router-dom';
import {Building2,Cloud,Monitor,Network} from 'lucide-react';
import {useLocale} from '../app/presentation';
import {previewBranches} from './previewBranches';

const icons={orchestra:Network,global:Cloud,local:Building2,agent:Monitor};
type PreviewNode={
  id:string;parentId:string;kind:keyof typeof icons;
  name:string;role:string;state:string;status:string;
};

/** A naturally reflowing hierarchy, independent of the draggable full-size graph. */
export function TopologyPreview({nodes}:{nodes:PreviewNode[]}) {
  const t=useLocale();
  const {visible,total}=previewBranches(nodes);
  return <>
    <ol className="topology-preview" aria-label={t('Топология сети')}>
      {visible.map(({row,depth})=>{
        const Icon=icons[row.kind];
        const repeatsRole=row.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(row.role.toLowerCase());
        return <li key={row.id} data-child={depth>0} style={{'--level':Math.min(depth,3)} as CSSProperties}>
          <Link className="topology-link" data-node-state={row.state} to={'/nodes?node='+encodeURIComponent(row.id)}>
            <Icon size={18} aria-hidden="true"/>
            <span className="topology-label">
              <strong>{row.name}</strong>
              {!repeatsRole&&<small>{row.role}</small>}
            </span>
            <span className="topology-condition">{row.status}</span>
          </Link>
        </li>;
      })}
    </ol>
    {total>visible.length&&<Link className="text-link" to="/nodes">{visible.length} / {total} · {t('Открыть схему сети')}</Link>}
  </>;
}
