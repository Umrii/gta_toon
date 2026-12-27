"""Architectural classification of buildings, with the reason and confidence kept for every choice.

A profile is a visual design rule for the renderer. Only `osm_tag`, `heritage_list` and
`manual_override` sources rest on a record about that building; `heuristic` ones are guesses from
size, use and location and must not be presented as historically verified.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from typing import Any, Mapping

PROFILES = ("grainger_classical", "georgian", "victorian_brick", "victorian_commercial", "retail_shopfront",
            "tyneside_terrace", "modern_commercial", "modern_glass", "industrial", "institutional", "religious")

NATURAL_MATERIAL = {
    "grainger_classical": "stone", "georgian": "brick", "victorian_brick": "brick", "victorian_commercial": "stone",
    "retail_shopfront": "render", "tyneside_terrace": "brick", "modern_commercial": "concrete", "modern_glass": "glass",
    "industrial": "metal", "institutional": "stone", "religious": "stone",
}

RELIGIOUS = {"church", "cathedral", "chapel", "mosque", "synagogue", "temple", "monastery"}
INDUSTRIAL = {"industrial", "warehouse", "garage", "garages", "shed", "service", "hangar", "carport", "hut", "container", "transformer_tower"}
INSTITUTIONAL = {"university", "college", "school", "hospital", "civic", "public", "government", "museum", "library", "townhall", "castle"}
HOUSES = {"house", "terrace", "semidetached_house", "detached", "semi"}
FLATS = {"apartments", "dormitory", "residential"}


@dataclass(frozen=True)
class Classification:
    profile: str
    reason: str
    source: str       # osm_tag | heritage_list | manual_override | heuristic
    confidence: str   # high | medium | low
    override: bool = False

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def classify(*, tags: Mapping[str, Any], building_type: str, area_m2: float, height_m: float, in_core: bool,
             street: str | None, listed: Mapping[str, Any] | None, override: Mapping[str, Any] | None,
             cfg: Mapping[str, Any], roll: int) -> Classification:
    """`roll` is a stable 0-99 hash, used only to vary buildings with no distinguishing evidence."""
    if override and override.get("profile"):
        return Classification(override["profile"], override["reason"], "manual_override", override.get("confidence", "medium"), True)
    t = building_type
    street = street or ""
    grade = f"Grade {listed['grade']} listed ({listed['entry']})" if listed else None
    if t in RELIGIOUS or tags.get("amenity") == "place_of_worship":
        return Classification("religious", f"OSM building={t}" if t in RELIGIOUS else "OSM amenity=place_of_worship", "osm_tag", "high")
    if t == "parking":
        return Classification("modern_commercial", "OSM building=parking", "osm_tag", "medium")
    if t in INDUSTRIAL:
        return Classification("industrial", f"OSM building={t}", "osm_tag", "medium")
    grainger = re.search(cfg["grainger_streets"], street) is not None
    victorian = re.search(cfg["victorian_commercial_streets"], street) is not None
    if listed:
        if t in INSTITUTIONAL:
            return Classification("institutional", f"{grade}; OSM building={t}", "heritage_list", "medium")
        if grainger and in_core:
            return Classification("grainger_classical", f"{grade} on {street}, laid out by Richard Grainger", "heritage_list", "medium")
        if victorian:
            return Classification("victorian_commercial", f"{grade} on {street}", "heritage_list", "medium")
        if t in HOUSES:
            return Classification("georgian" if roll < 50 else "tyneside_terrace", f"{grade}; OSM building={t}", "heritage_list", "low")
        if in_core:
            return Classification("georgian" if height_m < 14 else "victorian_commercial", f"{grade} in the historic core", "heritage_list", "low")
        return Classification("victorian_brick" if area_m2 < 900 else "institutional", f"{grade}", "heritage_list", "low")
    if t in INSTITUTIONAL:
        modern = height_m > 24 or roll < 45
        return Classification("modern_commercial" if modern and not in_core else "institutional", f"OSM building={t}, not listed", "osm_tag", "low")
    if t in HOUSES:
        return Classification("tyneside_terrace", f"OSM building={t}", "osm_tag", "medium")
    if height_m >= cfg["tall_building_m"]:
        return Classification("modern_glass" if roll < 55 else "modern_commercial", f"{height_m:.0f} m tall, not listed", "heuristic", "medium")
    if t in FLATS:
        if height_m > 13 or area_m2 > 700:
            return Classification("modern_commercial" if roll < 60 else "victorian_brick", f"OSM building={t}, large", "osm_tag", "low")
        return Classification("tyneside_terrace", f"OSM building={t}, house-sized", "osm_tag", "medium")
    if t == "office":
        return Classification("modern_glass" if roll < 50 else "modern_commercial", "OSM building=office, not listed", "osm_tag", "low")
    if area_m2 > 4000:
        return Classification("modern_commercial", "very large unlisted footprint", "heuristic", "medium")
    if grainger and in_core:
        return Classification("grainger_classical", f"unlisted, on {street} in the historic core", "heuristic", "low")
    if victorian:
        return Classification("victorian_commercial", f"unlisted, on {street}", "heuristic", "low")
    if t in {"retail", "commercial", "supermarket", "kiosk"} or re.search(cfg["shopping_streets"], street):
        if area_m2 > 1800:
            return Classification("modern_commercial", f"large footprint, OSM building={t}" + (f", on {street}" if street else ""), "heuristic", "low")
        return Classification("retail_shopfront", f"OSM building={t}" + (f", on {street}" if street else ""), "heuristic", "low")
    if in_core:
        return Classification("victorian_commercial" if roll < 60 else "georgian", "unlisted, in the historic core, no other evidence", "heuristic", "low")
    if area_m2 < 170 and height_m < 12:
        return Classification("tyneside_terrace", "house-sized footprint and height", "heuristic", "low")
    if area_m2 > 1200:
        return Classification("modern_commercial" if roll < 75 else "industrial" if height_m < 11 else "modern_glass", "large unlisted footprint", "heuristic", "low")
    return Classification("victorian_brick" if roll < 60 else "modern_commercial", "no distinguishing evidence", "heuristic", "low")
