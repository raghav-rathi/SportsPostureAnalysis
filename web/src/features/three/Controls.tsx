/**
 * Orbit controls on the on-demand loop: drags and damping call `invalidate()` through the controls'
 * change event, so nothing renders while the view is still. Registered as the scene's default controls
 * for the camera rig.
 */
import { type MutableRefObject, useEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

/** Set while the camera rig moves the camera itself, so its own update does not queue a second render. */
export const rigUpdate = { active: false };

export function Controls({ cancelRef }: { cancelRef: MutableRefObject<number> }) {
  const camera = useThree((s) => s.camera);
  const domElement = useThree((s) => s.gl.domElement);
  const invalidate = useThree((s) => s.invalidate);
  const set = useThree((s) => s.set);
  const controls = useMemo(() => new OrbitControls(camera, domElement), [camera, domElement]);

  useEffect(() => {
    controls.enableDamping = true;
    controls.dampingFactor = 0.14;
    controls.minDistance = 0.5;
    controls.maxDistance = 140;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    const onChange = () => {
      if (!rigUpdate.active) invalidate();
    };
    const onStart = () => {
      cancelRef.current += 1;
    };
    controls.addEventListener("change", onChange);
    controls.addEventListener("start", onStart);
    set({ controls });
    return () => {
      controls.removeEventListener("change", onChange);
      controls.removeEventListener("start", onStart);
      controls.dispose();
      set({ controls: null });
    };
  }, [controls, invalidate, set, cancelRef]);

  // Before the camera rig (-1) and the scene parts (0); negative priorities keep R3F's automatic render.
  useFrame(() => {
    controls.update();
  }, -2);

  return null;
}
