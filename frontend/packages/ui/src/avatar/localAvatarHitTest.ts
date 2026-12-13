import * as THREE from 'three';

/** Synchronous query in CSS viewport coordinates. Only the local desktop overlay installs a tester. */
export type LocalAvatarHitTest = (clientX: number, clientY: number) => boolean;

export interface AvatarHitSurface {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  model: THREE.Object3D;
}

export function localAvatarPicker({renderer, camera, scene, model}: AvatarHitSurface) {
  // This layer exists only while the local overlay accepts model input. The visual camera stays on layer 0.
  const layer = 31;
  const added: THREE.Mesh[] = [];
  const animated: THREE.Mesh[] = [];
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    if (object instanceof THREE.SkinnedMesh || object.morphTargetInfluences) animated.push(object);
    if (!object.layers.isEnabled(layer)) {
      object.layers.enable(layer);
      added.push(object);
    }
  });
  const pickCamera = new THREE.PerspectiveCamera();
  const pixel = new THREE.WebGLRenderTarget(1, 1);
  const color = new Uint8Array(4);
  let alive = true;

  const test: LocalAvatarHitTest = (clientX, clientY) => {
    const canvas = renderer.domElement;
    if (!alive || !canvas.isConnected || renderer.getContext().isContextLost()) return false;
    const rect = canvas.getBoundingClientRect();
    if (!(clientX >= rect.left && clientX < rect.right && clientY >= rect.top && clientY < rect.bottom)) return false;
    const x = Math.floor((clientX - rect.left) * canvas.width / rect.width);
    const y = Math.floor((clientY - rect.top) * canvas.height / rect.height);
    pickCamera.copy(camera, false);
    pickCamera.layers.set(layer);
    // Render just this pixel with the same pose, material alpha, texture masks and depth test.
    pickCamera.setViewOffset(canvas.width, canvas.height, x, y, 1, 1);
    const previous = renderer.getRenderTarget();
    // Skinning and morphs can extend past their rest-pose bounds. Avoid narrow-frustum rejection of posed limbs.
    const culled = animated.filter(mesh => mesh.frustumCulled);
    try {
      for (const mesh of culled) mesh.frustumCulled = false;
      renderer.setRenderTarget(pixel);
      renderer.render(scene, pickCamera);
      color.fill(0);
      renderer.readRenderTargetPixels(pixel, 0, 0, 1, 1, color);
      return color[3] > 0;
    } catch {
      return false;
    } finally {
      renderer.setRenderTarget(previous);
      for (const mesh of culled) mesh.frustumCulled = true;
    }
  };

  function dispose() {
    alive = false;
    for (const mesh of added) mesh.layers.disable(layer);
    pixel.dispose();
  }
  return {test, dispose};
}
