// Project only the selected Local's direct Agent children and displayable inventory fields.
export function siteInventory(rows, siteId, globalId) {
  const registered = rows.some(({node}) => node.id === siteId && node.kind === 'local' &&
    node.enabled && node.parentId === globalId);
  if (!registered) throw Error('Площадка больше недоступна.');
  return rows.filter(({node}) => node.kind === 'agent' && node.parentId === siteId).map(({node,report}) => {
    const inventory = node.enabled ? report?.inventory : null;
    return {name:node.name, enabled:node.enabled, seen:report?.seen ?? null, platform:inventory?.platform,
      architecture:inventory?.architecture, logicalProcessors:inventory?.logicalProcessors};
  });
}
