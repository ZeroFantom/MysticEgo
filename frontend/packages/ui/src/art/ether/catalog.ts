import data from './catalog.json';

const stickers = import.meta.glob<string>('./stickers/*.webp',{eager:true,query:'?url',import:'default'});
const portraits = import.meta.glob<string>('./portraits/*.webp',{eager:true,query:'?url',import:'default'});

const etherStickers = data.stickers.map(item => ({...item,src:stickers['./stickers/'+item.file]}));
export const etherStickerPacks = data.stickerPacks.map(pack => ({
  ...pack, stickers:etherStickers.filter(sticker => sticker.pack===pack.id),
}));
export const etherPortraits = data.portraits.map(item => ({
  ...item, path:'/assets/'+item.file, src:portraits['./portraits/'+item.file],
}));

const stickersById = new Map(etherStickers.map(item => [item.id,item]));
const portraitsByPath = new Map(etherPortraits.map(item => [item.path,item]));
export const findEtherSticker = (id:string) => stickersById.get(id.toLowerCase());
export const findEtherPortrait = (path?:string) => path ? portraitsByPath.get(path) : undefined;
