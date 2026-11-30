/**
 * Avatar models and clips are self-contained assets. Never resolve remote
 * textures, buffers or material files embedded in an untrusted asset.
 * Blob URLs are also generated internally by GLTFLoader for embedded images.
 * The root is selected by the authenticated application, not by asset metadata.
 */
export function avatarResourceUrl(rootUrl:string, requestedUrl:string):string {
 if(requestedUrl===rootUrl||requestedUrl.startsWith('blob:')||requestedUrl.startsWith('data:'))return requestedUrl;
 // A local invalid resource fails decoding rather than making a network request.
 return 'data:application/octet-stream,';
}
