/** Stable parent-first order for the small overview. A filtered parent, cycle
 * or duplicate must never hide an otherwise visible row or recurse forever. */
export function previewBranches<T extends {id:string;parentId:string}>(rows:readonly T[],limit=250) {
  const unique=new Map<string,T>();
  for (const row of rows) if (!unique.has(row.id)) unique.set(row.id,row);
  const children=new Map<string,T[]>();
  const roots:T[]=[];
  for (const row of unique.values()) {
    if (!row.parentId||!unique.has(row.parentId)||row.parentId===row.id) {
      roots.push(row);
      continue;
    }
    const group=children.get(row.parentId)??[];
    group.push(row);
    children.set(row.parentId,group);
  }
  const visible:{row:T;depth:number}[]=[];
  const seen=new Set<string>();
  for (const start of [...roots,...unique.values()]) {
    if (visible.length>=limit) break;
    if (seen.has(start.id)) continue;
    const pending=[{row:start,depth:0}];
    while (pending.length && visible.length<limit) {
      const current=pending.pop()!;
      if (seen.has(current.row.id)) continue;
      seen.add(current.row.id);
      visible.push(current);
      const group=children.get(current.row.id)??[];
      for (let i=group.length-1;i>=0;i--) pending.push({row:group[i],depth:current.depth+1});
    }
  }
  return {visible,total:unique.size};
}
