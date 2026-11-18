"""Pure helpers for parsing OSM 3D tags and resolving building heights with provenance.

Every resolved value carries a `source` and `confidence` so estimated values are
never presented as measured facts.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Any, Mapping

_FEET_INCHES = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*\")?\s*$")
_NUMBER_UNIT = re.compile(r"^\s*(-?\d+(?:[.,]\d+)?)\s*(m|metres?|meters?|ft|feet|foot)?\s*$", re.IGNORECASE)


def _clean(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    text = str(value).strip()
    if not text or text.lower() in {"nan", "none", "unknown", "fixme"}:
        return None
    # Multiple values ("12;15"): take the first, the OSM convention for primary value.
    return text.split(";")[0].strip()


def parse_length_m(value: Any) -> float | None:
    """Parse an OSM length tag (height, min_height, roof:height, width) into metres."""
    text = _clean(value)
    if text is None:
        return None
    match = _FEET_INCHES.match(text)
    if match:
        feet = float(match.group(1))
        inches = float(match.group(2) or 0)
        return round((feet * 12 + inches) * 0.0254, 3)
    match = _NUMBER_UNIT.match(text)
    if not match:
        return None
    number = float(match.group(1).replace(",", "."))
    unit = (match.group(2) or "m").lower()
    if unit in {"ft", "feet", "foot"}:
        number *= 0.3048
    return number if number >= 0 else None


def parse_levels(value: Any) -> float | None:
    """Parse building:levels-style tags. Fractional levels are allowed; negatives rejected."""
    text = _clean(value)
    if text is None:
        return None
    try:
        number = float(text.replace(",", "."))
    except ValueError:
        return None
    return number if 0 <= number <= 200 else None


def parse_angle_deg(value: Any) -> float | None:
    text = _clean(value)
    if text is None:
        return None
    try:
        number = float(text.rstrip("°"))
    except ValueError:
        return None
    return number if 0 < number < 90 else None


_COMPASS = {"N": 0, "NNE": 22.5, "NE": 45, "ENE": 67.5, "E": 90, "ESE": 112.5, "SE": 135, "SSE": 157.5,
            "S": 180, "SSW": 202.5, "SW": 225, "WSW": 247.5, "W": 270, "WNW": 292.5, "NW": 315, "NNW": 337.5}


def parse_direction_deg(value: Any) -> float | None:
    """roof:direction as a bearing in degrees clockwise from north."""
    text = _clean(value)
    if text is None:
        return None
    if text.upper() in _COMPASS:
        return float(_COMPASS[text.upper()])
    try:
        return float(text) % 360
    except ValueError:
        return None


@dataclass(frozen=True)
class LidarEvidence:
    """Summary of LiDAR samples within one (eroded) footprint."""
    pixels: int
    above_fraction: float  # fraction of pixels where DSM - DTM exceeds the building threshold
    height_p90_m: float    # 90th percentile DSM minus footprint base elevation
    dsm_std_m: float


@dataclass(frozen=True)
class ResolvedHeight:
    height_m: float
    source: str        # osm_height | osm_levels_estimate | lidar_estimate | fallback_estimate
    confidence: str    # high | medium | low
    levels: float | None
    levels_source: str | None


def lidar_assessment(evidence: LidarEvidence | None, cfg: Mapping[str, Any]) -> tuple[bool, str]:
    """Decide whether LiDAR evidence is usable and with which confidence.

    Rejects small samples, footprints mostly at ground level (new building after
    the survey, demolition, or misalignment) and rough, partially covered samples
    that look like vegetation rather than a roof.
    """
    if evidence is None or evidence.pixels < int(cfg["lidar_min_pixels"]):
        return False, "insufficient_pixels"
    if not (cfg["lidar_min_height_m"] <= evidence.height_p90_m <= cfg["lidar_max_height_m"]):
        return False, "implausible_height"
    if evidence.above_fraction < cfg["lidar_min_above_fraction"]:
        return False, "mostly_ground_or_vegetation"
    if evidence.above_fraction < cfg["lidar_high_above_fraction"] or evidence.dsm_std_m > cfg["lidar_rough_std_m"]:
        return True, "low"
    return True, "medium"


def storey_height(building_type: str | None, cfg: Mapping[str, Any]) -> float:
    table: Mapping[str, float] = cfg["storey_height_m"]
    return float(table.get(building_type or "", table["default"]))


def resolve_height(tags: Mapping[str, Any], lidar: LidarEvidence | None, cfg: Mapping[str, Any]) -> ResolvedHeight:
    """Resolve total height (ground to top of roof) using the approved priority order:
    OSM height -> OSM levels estimate -> LiDAR estimate -> type-based fallback."""
    building_type = _clean(tags.get("building:part")) or _clean(tags.get("building"))
    if building_type in {"yes", "part"}:
        building_type = _clean(tags.get("building")) or "yes"
    levels = parse_levels(tags.get("building:levels"))
    roof_levels = parse_levels(tags.get("roof:levels")) or 0.0
    roof_height = parse_length_m(tags.get("roof:height"))
    storey = storey_height(building_type, cfg)

    height = parse_length_m(tags.get("height"))
    if height is not None and 0.5 <= height <= 400:
        return ResolvedHeight(height, "osm_height", "high", levels, "osm" if levels is not None else None)

    if levels is not None and levels > 0:
        estimate = levels * storey + (roof_height if roof_height is not None else roof_levels * storey)
        return ResolvedHeight(round(estimate, 2), "osm_levels_estimate", "medium", levels, "osm")

    usable, confidence = lidar_assessment(lidar, cfg)
    if usable and lidar is not None:
        estimated_levels = max(1.0, round(lidar.height_p90_m / storey))
        return ResolvedHeight(round(lidar.height_p90_m, 2), "lidar_estimate", confidence,
                              estimated_levels, "estimated_from_height")

    fallback_table: Mapping[str, float] = cfg["fallback_height_m"]
    fallback = float(fallback_table.get(building_type or "", fallback_table["default"]))
    return ResolvedHeight(fallback, "fallback_estimate", "low",
                          max(1.0, round(fallback / storey)), "estimated_from_height")


def resolve_min_height(tags: Mapping[str, Any], building_type: str | None, cfg: Mapping[str, Any]) -> tuple[float, str]:
    value = parse_length_m(tags.get("min_height"))
    if value is not None:
        return value, "osm_min_height"
    min_level = parse_levels(tags.get("building:min_level"))
    if min_level:
        return round(min_level * storey_height(building_type, cfg), 2), "osm_min_level_estimate"
    return 0.0, "default_ground"
