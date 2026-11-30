import React from 'react';
import { MapPin, ExternalLink } from 'lucide-react';

/**
 * LocationComparisonMap
 * Zero-dependency, responsive SVG coordinate comparison visualization for Admin Verification.
 * Projects actual saved citizen and worker GPS coordinates into local metric space.
 * Never fabricates mock markers when coordinates are missing.
 */
export default function LocationComparisonMap({ citizen, worker, distanceMeters, thresholdMeters = 50, status }) {
  const hasCitizen = citizen?.latitude != null && citizen?.longitude != null;
  const hasWorker = worker?.latitude != null && worker?.longitude != null;

  if (!hasCitizen || !hasWorker) {
    return (
      <div className="p-4 bg-[#ECEAE2]/40 border border-[#DCDDD4] rounded-lg text-center text-[11px] text-[#68716A]">
        Map visualization unavailable — genuine GPS coordinates are required for both citizen report and worker completion.
      </div>
    );
  }

  const cLat = Number(citizen.latitude);
  const cLon = Number(citizen.longitude);
  const wLat = Number(worker.latitude);
  const wLon = Number(worker.longitude);

  // Local equirectangular projection in meters relative to midpoint
  const midLat = (cLat + wLat) / 2;
  const midLon = (cLon + wLon) / 2;
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.cos((midLat * Math.PI) / 180);

  const cxMeters = (cLon - midLon) * metersPerDegLon;
  const cyMeters = (cLat - midLat) * metersPerDegLat;
  const wxMeters = (wLon - midLon) * metersPerDegLon;
  const wyMeters = (wLat - midLat) * metersPerDegLat;

  const maxOffset = Math.max(
    Math.abs(cxMeters),
    Math.abs(cyMeters),
    Math.abs(wxMeters),
    Math.abs(wyMeters),
    thresholdMeters * 0.6,
    15
  );
  const halfSpanMeters = maxOffset * 1.65;

  const width = 420;
  const height = 210;
  const pad = 28;
  const usableW = width - pad * 2;
  const usableH = height - pad * 2;
  const pxPerMeter = Math.min(usableW, usableH) / (halfSpanMeters * 2);

  const toSvgX = (xm) => width / 2 + xm * pxPerMeter;
  const toSvgY = (ym) => height / 2 - ym * pxPerMeter; // North is up

  const cSvgX = toSvgX(cxMeters);
  const cSvgY = toSvgY(cyMeters);
  const wSvgX = toSvgX(wxMeters);
  const wSvgY = toSvgY(wyMeters);

  const lineMidX = (cSvgX + wSvgX) / 2;
  const lineMidY = (cSvgY + wSvgY) / 2;

  const thresholdRadiusPx = Math.min(thresholdMeters * pxPerMeter, usableH * 0.48);
  const cAccRadiusPx = citizen.accuracy_meters ? Math.min(citizen.accuracy_meters * pxPerMeter, 45) : 0;
  const wAccRadiusPx = worker.accuracy_meters ? Math.min(worker.accuracy_meters * pxPerMeter, 45) : 0;

  const isOutside = status === 'OUTSIDE_THRESHOLD';
  const isInsufficient = status === 'INSUFFICIENT_ACCURACY';
  const lineColor = isOutside ? '#B4483E' : isInsufficient ? '#8F6A2A' : '#367454';

  const osmUrl = `https://www.openstreetmap.org/?mlat=${wLat}&mlon=${wLon}#map=18/${wLat}/${wLon}`;

  return (
    <div className="bg-white border border-[#DCDDD4] rounded-lg p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-[#252C29] flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-[#254A40]" />
          Relative Spatial Comparison Plot (True Scale)
        </span>
        <a
          href={osmUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#254A40] hover:underline flex items-center gap-1 font-medium"
        >
          Open in OpenStreetMap <ExternalLink className="w-3 h-3" />
        </a>
      </div>

      <div className="w-full overflow-hidden rounded border border-[#ECEAE2] bg-[#FBFBF9]">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-48 block" role="img" aria-label="Citizen vs Worker GPS location comparison map">
          {/* Subtle grid */}
          <defs>
            <pattern id="locGrid" width="30" height="30" patternUnits="userSpaceOnUse">
              <path d="M 30 0 L 0 0 0 30" fill="none" stroke="#ECEAE2" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width={width} height={height} fill="url(#locGrid)" />

          {/* Configured threshold radius around Citizen Reported Location */}
          <circle
            cx={cSvgX}
            cy={cSvgY}
            r={thresholdRadiusPx}
            fill="#254A40"
            fillOpacity="0.05"
            stroke="#254A40"
            strokeOpacity="0.25"
            strokeDasharray="4 3"
            strokeWidth="1"
          />

          {/* GPS accuracy halos */}
          {cAccRadiusPx > 2 && (
            <circle cx={cSvgX} cy={cSvgY} r={cAccRadiusPx} fill="#1D70B8" fillOpacity="0.12" />
          )}
          {wAccRadiusPx > 2 && (
            <circle cx={wSvgX} cy={wSvgY} r={wAccRadiusPx} fill="#8F6A2A" fillOpacity="0.14" />
          )}

          {/* Connecting line */}
          <line
            x1={cSvgX}
            y1={cSvgY}
            x2={wSvgX}
            y2={wSvgY}
            stroke={lineColor}
            strokeWidth="2"
            strokeDasharray="5 3"
          />

          {/* Distance badge on midpoint */}
          {distanceMeters !== null && distanceMeters !== undefined && (
            <g transform={`translate(${lineMidX}, ${lineMidY - 12})`}>
              <rect x="-34" y="-10" width="68" height="16" rx="4" fill="white" stroke={lineColor} strokeWidth="1" />
              <text x="0" y="1" textAnchor="middle" fontSize="9" fontWeight="bold" fill={lineColor}>
                ~{distanceMeters} m
              </text>
            </g>
          )}

          {/* Citizen Marker */}
          <g transform={`translate(${cSvgX}, ${cSvgY})`}>
            <circle r="6" fill="#1D70B8" stroke="white" strokeWidth="2" />
            <text y="16" textAnchor="middle" fontSize="9" fontWeight="600" fill="#1D70B8">
              Citizen
            </text>
          </g>

          {/* Worker Marker */}
          <g transform={`translate(${wSvgX}, ${wSvgY})`}>
            <circle r="6" fill="#8F6A2A" stroke="white" strokeWidth="2" />
            <text y="-10" textAnchor="middle" fontSize="9" fontWeight="600" fill="#8F6A2A">
              Worker
            </text>
          </g>

          {/* North indicator */}
          <g transform={`translate(${width - 20}, 20)`}>
            <text x="0" y="0" textAnchor="middle" fontSize="9" fontWeight="bold" fill="#68716A">
              N ↑
            </text>
          </g>
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#68716A]">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#1D70B8] inline-block" /> Citizen Incident GPS
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#8F6A2A] inline-block" /> Worker Completion GPS
          </span>
          <span className="flex items-center gap-1">
            <span className="w-3 h-0 border-t border-dashed border-[#254A40] inline-block" /> {thresholdMeters}m Threshold
          </span>
        </div>
        <span>Shaded halos indicate reported GPS accuracy</span>
      </div>
    </div>
  );
}
