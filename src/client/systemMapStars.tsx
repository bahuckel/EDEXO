/**
 * A star on the System map: the pictures of client/starLook.ts put together, the surface turning behind the disc and
 * what surrounds it drifting. Still with Motion below "full". Under them stays the plain disc in the class's colours,
 * which is all there is until the pictures are drawn (and in tests, which cannot draw).
 */
import { useId, useMemo } from "react";
import { planetSeed } from "@shared/planetLook";
import type { SystemMapBodyDetailDTO } from "@shared/types";
import { usePicture } from "./mapPictures";
import { motionLevel } from "./motionCore";
import {
  DUST_TILT,
  dustBands,
  jetTilt,
  prominencePaths,
  renderStarAround,
  renderStarSurface,
  starLookOf,
  STAR_AROUND_PX,
  STAR_TEXTURE_H,
  STAR_TEXTURE_W,
  type StarLook,
} from "./starLook";
import type { MapItem } from "./systemMapModel";

const css = (c: readonly number[]) => `rgb(${c.map((v) => Math.round(v)).join(",")})`;

function Turn({ by, seconds, cx, cy }: { by: number; seconds: number; cx: number; cy: number }) {
  return motionLevel() === "full" ? (
    <animateTransform attributeName="transform" type="rotate" from={`0 ${cx} ${cy}`} to={`${by} ${cx} ${cy}`} dur={`${seconds}s`} repeatCount="indefinite" />
  ) : null;
}

function Prominences({ look, cx, cy, r }: { look: StarLook; cx: number; cy: number; r: number }) {
  const paths = useMemo(() => prominencePaths(look), [look]);
  return (
    <g transform={`translate(${cx} ${cy}) scale(${r})`} fill="none" stroke={css(look.hi)} strokeLinecap="round">
      {paths.map((d, i) => (
        <path key={i} d={d} strokeWidth={0.035} opacity={0.75} />
      ))}
    </g>
  );
}

/** Half of a young star's dust disc: the far half goes behind it, the near one in front. */
function DustDisc({ look, cx, cy, r, near }: { look: StarLook; cx: number; cy: number; r: number; near: boolean }) {
  const bands = useMemo(() => dustBands(look), [look]);
  return (
    <g transform={`translate(${cx} ${cy}) rotate(${DUST_TILT}) scale(${r})`} fill="none">
      {bands.map((b, i) => (
        <path key={i} d={near ? b.near : b.far} stroke={b.colour} strokeWidth={b.width} opacity={near ? b.opacity : b.opacity * 0.6} />
      ))}
    </g>
  );
}

export function starLookFor(it: MapItem, det: SystemMapBodyDetailDTO | undefined): StarLook {
  return starLookOf(it.starClass!, it.giant === true, planetSeed(det?.bodyKey ?? `${it.node.bodyName}:${it.node.bodyId}`), {
    tempK: det?.surfaceTemperature,
    ageMy: det?.ageMy,
    rotationS: det?.rotationPeriod,
    suns: it.suns,
  });
}

export function StarDisc({ it, det }: { it: MapItem; det: SystemMapBodyDetailDTO | undefined }) {
  const { cx, cy, r } = it;
  const look = useMemo(
    () => starLookFor(it, det),
    // What the look is made of: the layout gives a new item with every scan of the system.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [it.starClass, it.giant, it.suns, det?.bodyKey, det?.surfaceTemperature, det?.ageMy, det?.rotationPeriod],
  );
  const key = JSON.stringify(look);
  // A supergiant's disc is three times a sun-like star's: finer pictures for it.
  const fine = r > 38 ? 2 : 1;
  const tw = STAR_TEXTURE_W * fine;
  const ap = Math.round(STAR_AROUND_PX * (fine > 1 ? 1.6 : 1));
  const surface = usePicture(look.surface === "none" ? null : `star|${tw}|${key}`, tw, STAR_TEXTURE_H * fine, () => renderStarSurface(look, tw));
  const around = usePicture(`around|${ap}|${key}`, ap, ap, () => renderStarAround(look, ap));
  const clip = `sm-st-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const reach = look.reach * r;
  const jets = look.around === "jets";
  // Half a turn shows on the disc: the whole picture is twice the disc wide; a second copy follows it round.
  const w = 4 * r;
  const [from, to] = look.backwards ? [-w, 0] : [0, -w];
  return (
    <g pointerEvents="none">
      {look.around === "dust" ? <DustDisc look={look} cx={cx} cy={cy} r={r} near={false} /> : null}
      {around ? (
        <g transform={jets ? `rotate(${jetTilt(look)} ${cx} ${cy})` : undefined}>
          <g>
            <image href={around} x={cx - reach} y={cy - reach} width={2 * reach} height={2 * reach} />
            {/* A neutron star's jets sweep round; a corona only drifts. */}
            {jets && look.key !== "N" ? null : <Turn by={look.backwards ? -360 : 360} seconds={look.key === "N" ? look.turnS * 2 : 420} cx={cx} cy={cy} />}
          </g>
        </g>
      ) : (
        <circle cx={cx} cy={cy} r={r * 1.45} fill="url(#smStarGlow)" />
      )}
      <Prominences look={look} cx={cx} cy={cy} r={r} />
      <circle cx={cx} cy={cy} r={r} fill={look.key === "H" ? "#000000" : `url(#smStar-${look.key})`} stroke={css(look.lo)} strokeWidth={look.key === "H" ? 0 : 0.6} />
      {surface ? (
        <>
          <clipPath id={clip}>
            <circle cx={cx} cy={cy} r={r} />
          </clipPath>
          <g clipPath={`url(#${clip})`}>
            <g>
              <image href={surface} x={cx - r} y={cy - r} width={w} height={2 * r} preserveAspectRatio="none" />
              <image href={surface} x={cx - r + w} y={cy - r} width={w} height={2 * r} preserveAspectRatio="none" />
              {motionLevel() === "full" ? (
                <animateTransform attributeName="transform" type="translate" from={`${from} 0`} to={`${to} 0`} dur={`${look.turnS}s`} repeatCount="indefinite" />
              ) : null}
            </g>
          </g>
          <circle cx={cx} cy={cy} r={r} fill="url(#smStarLimb)" />
        </>
      ) : null}
      {look.around === "dust" ? <DustDisc look={look} cx={cx} cy={cy} r={r} near /> : null}
    </g>
  );
}
