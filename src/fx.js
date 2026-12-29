// One GPU pass over every splat: applies the ceiling cut. The scan's own lighting is left untouched: colour (exposure included)
// is graded on the final picture in grade.js, so stand-ins and kit get the same grade as the scan.
import * as THREE from 'three';
import { dyno } from '@sparkjsdev/spark';

export function createFx() {
  const uLook = dyno.dynoVec4(new THREE.Vector4(1, 1, 0, 0), 'tvLook'); // unused, unused, clipY, clipOn

  const modifier = dyno.dynoBlock({ gsplat: dyno.Gsplat }, { gsplat: dyno.Gsplat }, ({ gsplat }) => {
    const d = new dyno.Dyno({
      inTypes: { gsplat: dyno.Gsplat, look: 'vec4' },
      outTypes: { gsplat: dyno.Gsplat },
      inputs: { gsplat, look: uLook },
      statements: ({ inputs, outputs }) => dyno.unindentLines(`
        ${outputs.gsplat} = ${inputs.gsplat};
        if (isGsplatActive(${outputs.gsplat}.flags)) {
          if (${inputs.look}.w > 0.5 && ${outputs.gsplat}.center.y > ${inputs.look}.z) ${outputs.gsplat}.rgba.a = 0.0;
          ${outputs.gsplat}.rgba.rgb = max(${outputs.gsplat}.rgba.rgb, vec3(0.0));
        }
      `),
    });
    return { gsplat: d.outputs.gsplat };
  });

  return {
    modifier,
    setLook({ clipOn, clipY }) { uLook.value.set(1, 1, clipY, clipOn ? 1 : 0); },
    look: () => ({ clipOn: uLook.value.w > 0.5, clipY: uLook.value.z }),
  };
}

