"""Extract the approved TYNE CITY Newcastle core from OpenStreetMap.

From the repository root (with the project virtual environment active):
    python scripts/map-pipeline/extract_osm.py --check-config
    python scripts/map-pipeline/extract_osm.py --confirm-boundary

The explicit confirmation flag prevents an accidental network query before
the project owner has approved the configured boundary.

Outputs (all gitignored):
    data/raw/osm/                 graphml files + OSMnx HTTP cache
    data/processed/osm/*.geojson  EPSG:4326 layers
    data/processed/osm/newcastle-projected.gpkg  EPSG:27700 layers
    data/processed/osm/manifest.json, qa_report.json, qa_report.md
"""
from __future__ import annotations

import argparse
import json
import logging
import math
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, TypeVar

import geopandas as gpd
import osmnx as ox
import pandas as pd
import shapely
from pyproj import Transformer
from shapely.geometry import box

ROOT = Path(__file__).resolve().parents[2]
CONFIG_PATH = ROOT / "data" / "configs" / "newcastle-core.json"
RAW_DIR = ROOT / "data" / "raw" / "osm"
PROCESSED_DIR = ROOT / "data" / "processed" / "osm"
LOG = logging.getLogger("tyne_city.extract_osm")

T = TypeVar("T")

# Feature queries. Kept to a handful of union queries so Overpass is not hammered.
BUILDING_TAGS: dict[str, Any] = {"building": True, "building:part": True}
TRANSPORT_TAGS: dict[str, Any] = {
    "highway": True,
    "railway": ["rail", "light_rail", "subway", "tram", "narrow_gauge", "platform", "station"],
    "man_made": ["bridge"],
}
ENVIRONMENT_TAGS: dict[str, Any] = {
    "leisure": ["park", "garden", "pitch", "playground", "common", "recreation_ground", "stadium"],
    "landuse": ["grass", "recreation_ground", "cemetery", "village_green", "forest", "meadow",
                "railway", "flowerbed"],
    "natural": ["water", "wood", "scrub", "grassland", "heath"],
    "water": True,
    "waterway": ["river", "riverbank", "canal", "stream", "dock"],
    "historic": True,
    "tourism": ["attraction", "museum", "viewpoint", "gallery", "artwork"],
    "amenity": ["place_of_worship", "theatre", "townhall", "university", "library", "arts_centre"],
}

# Tags that are preserved for buildings/parts even if mostly empty (required by the realism plan).
BUILDING_KEY_TAGS = [
    "height", "min_height", "building:levels", "building:min_level", "roof:shape", "roof:height",
    "roof:levels", "roof:angle", "roof:orientation", "roof:direction", "roof:material",
    "roof:colour", "building:material", "building:colour", "building:use", "building:type",
    "name", "building", "building:part", "heritage", "listed_status", "start_date", "layer",
]


def load_config() -> dict[str, Any]:
    with CONFIG_PATH.open(encoding="utf-8") as file:
        return json.load(file)


def validate_config(cfg: dict[str, Any]) -> None:
    bbox = cfg["bbox"]
    west, south, east, north = (float(bbox[k]) for k in ("west", "south", "east", "north"))
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
        raise ValueError("Invalid bbox: expected west < east and south < north in EPSG:4326")
    if (east - west) * (north - south) > 0.01:
        raise ValueError("bbox is larger than expected for the initial area; refusing to query")
    origin = cfg["coordinate_system"]["local_origin"]
    if not (-90 <= float(origin["latitude"]) <= 90):
        raise ValueError("Local origin latitude is outside valid bounds")
    if not (-180 <= float(origin["longitude"]) <= 180):
        raise ValueError("Local origin longitude is outside valid bounds")
    if not (west <= float(origin["longitude"]) <= east and south <= float(origin["latitude"]) <= north):
        raise ValueError("Local origin is outside the configured bbox")
    if float(cfg["coordinate_system"].get("scale", 1.0)) <= 0:
        raise ValueError("Coordinate scale must be positive")


ENDPOINTS: list[str] = []


def with_retries(label: str, operation: Callable[[], T], attempts: int, base_delay: int) -> T:
    """Retry transient service/network errors with bounded exponential backoff.

    Each attempt uses the next configured Overpass endpoint, so a single dead
    backend behind a DNS round-robin does not fail the whole extraction.
    """
    for attempt in range(1, attempts + 1):
        if ENDPOINTS:
            ox.settings.overpass_url = ENDPOINTS[(attempt - 1) % len(ENDPOINTS)]
            LOG.info("%s: using %s", label, ox.settings.overpass_url)
        try:
            return operation()
        except Exception as exc:  # noqa: BLE001 - OSMnx raises several error types
            if attempt == attempts:
                raise
            delay = min(base_delay * (2 ** (attempt - 1)), 60)
            LOG.warning("%s failed (%s) attempt %s/%s; retrying in %ss",
                        label, type(exc).__name__, attempt, attempts, delay)
            time.sleep(delay)
    raise RuntimeError(f"{label} failed without returning a result")


def _scalarise(value: Any) -> Any:
    if isinstance(value, (list, tuple, set, dict)):
        return json.dumps(sorted(value) if isinstance(value, set) else value, default=str)
    if isinstance(value, float) and math.isnan(value):
        return None
    return value


def sanitise(frame: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Flatten list/dict cells to JSON strings so GeoJSON/GPKG drivers accept them."""
    out = frame.copy()
    for column in out.columns:
        if column == out.geometry.name:
            continue
        if out[column].dtype == object:
            out[column] = out[column].map(_scalarise)
    return out


def features_to_frame(features: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """OSMnx 2.x indexes features by (element, id). Keep both as explicit columns."""
    frame = features.reset_index()
    frame = frame.rename(columns={"element": "osm_element_type", "id": "osm_id"})
    frame["osm_key"] = frame["osm_element_type"].astype(str) + "/" + frame["osm_id"].astype(str)
    return frame


def repair_geometries(frame: gpd.GeoDataFrame, stats: dict[str, int]) -> gpd.GeoDataFrame:
    """Drop empty geometries and repair invalid ones with make_valid, counting both."""
    if frame.empty:
        return frame
    frame = frame[frame.geometry.notna()].copy()
    empty = frame.geometry.is_empty
    stats["dropped_empty"] = stats.get("dropped_empty", 0) + int(empty.sum())
    frame = frame[~empty].copy()
    invalid = ~frame.geometry.is_valid
    stats["invalid_found"] = stats.get("invalid_found", 0) + int(invalid.sum())
    if invalid.any():
        frame.loc[invalid, "geometry"] = shapely.make_valid(frame.loc[invalid, "geometry"].values)
        still_bad = ~frame.geometry.is_valid | frame.geometry.is_empty
        stats["dropped_unrepairable"] = stats.get("dropped_unrepairable", 0) + int(still_bad.sum())
        stats["repaired"] = stats.get("repaired", 0) + int(invalid.sum() - still_bad.sum())
        frame = frame[~still_bad].copy()
    return frame


def polygonal_only(frame: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """After make_valid a polygon can become a GeometryCollection; keep polygonal parts."""
    def keep(geom: Any) -> Any:
        if geom.geom_type in ("Polygon", "MultiPolygon"):
            return geom
        if geom.geom_type == "GeometryCollection":
            polys = [g for g in geom.geoms if g.geom_type in ("Polygon", "MultiPolygon")]
            return shapely.union_all(polys) if polys else None
        return None
    frame = frame.copy()
    frame["geometry"] = frame.geometry.map(keep)
    return frame[frame.geometry.notna() & ~frame.geometry.is_empty]


def has(frame: gpd.GeoDataFrame, column: str) -> pd.Series:
    if column not in frame.columns:
        return pd.Series(False, index=frame.index)
    return frame[column].notna()


def tag_in(frame: gpd.GeoDataFrame, column: str, values: list[str] | None = None) -> pd.Series:
    if column not in frame.columns:
        return pd.Series(False, index=frame.index)
    if values is None:
        return frame[column].notna()
    return frame[column].isin(values)


def write_geojson(frame: gpd.GeoDataFrame, output: Path) -> None:
    """Write WGS84 GeoJSON, including a valid empty FeatureCollection."""
    if frame.empty:
        output.write_text(json.dumps({"type": "FeatureCollection", "features": []}), encoding="utf-8")
        return
    sanitise(frame).to_crs("EPSG:4326").to_file(output, driver="GeoJSON")


def coverage(frame: gpd.GeoDataFrame, columns: list[str]) -> dict[str, dict[str, float]]:
    total = len(frame)
    result: dict[str, dict[str, float]] = {}
    for column in columns:
        count = int(has(frame, column).sum())
        result[column] = {"count": count, "percent": round(100 * count / total, 1) if total else 0.0}
    return result


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check-config", action="store_true",
                        help="Validate and print the configured area without querying Overpass.")
    parser.add_argument("--confirm-boundary", action="store_true",
                        help="Confirm the project owner has approved the configured extraction boundary.")
    return parser.parse_args()


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    args = parse_args()
    cfg = load_config()
    validate_config(cfg)

    bbox = cfg["bbox"]
    bbox_tuple = (bbox["west"], bbox["south"], bbox["east"], bbox["north"])  # OSMnx 2.x order
    source_crs = cfg["coordinate_system"]["source_crs"]
    target_crs = cfg["coordinate_system"]["projected_crs"]
    LOG.info("Configured bbox (west, south, east, north): %s", bbox_tuple)
    LOG.info("CRS: %s -> %s", source_crs, target_crs)
    LOG.info("Local origin: %s", cfg["coordinate_system"]["local_origin"]["name"])

    if args.check_config:
        LOG.info("Configuration is valid. Owner approval flag: %s. No network request was made.",
                 cfg.get("owner_approved_for_extraction", False))
        return 0

    if not args.confirm_boundary or not cfg.get("owner_approved_for_extraction", False):
        raise SystemExit(
            "Extraction blocked: obtain the project owner's approval, set "
            "owner_approved_for_extraction=true in the config, and pass --confirm-boundary."
        )

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

    # Cache Overpass responses locally so reruns do not re-query the service.
    ox.settings.use_cache = True
    ox.settings.cache_folder = str(RAW_DIR / "cache")
    ox.settings.log_console = False
    ox.settings.timeout = int(cfg["overpass"]["timeout_seconds"])
    ox.settings.max_query_area_size = 50_000_000
    ENDPOINTS[:] = list(cfg["overpass"].get("endpoints", []))
    attempts = max(int(cfg["overpass"]["max_retries"]), len(ENDPOINTS))
    base_delay = int(cfg["overpass"]["retry_backoff_seconds"])
    started = time.perf_counter()
    LOG.info("OSMnx %s, GeoPandas %s, Shapely %s", ox.__version__, gpd.__version__, shapely.__version__)

    # --- Navigation graphs (unsimplified so every edge maps to exactly one OSM way) ---
    graphs: dict[str, Any] = {}
    for label, network_type in (("drive", cfg["features"]["roads_network_type"]), ("walk", "walk")):
        LOG.info("Downloading %s network graph...", label)
        graph = with_retries(
            f"{label} graph",
            lambda nt=network_type: ox.graph.graph_from_bbox(
                bbox_tuple, network_type=nt, simplify=False, retain_all=True, truncate_by_edge=True),
            attempts, base_delay)
        if graph.number_of_edges() == 0:
            raise RuntimeError(f"OSMnx returned an empty {label} graph")
        ox.io.save_graphml(graph, filepath=RAW_DIR / f"{label}.graphml")
        graphs[label] = graph

    # --- Feature queries ---
    LOG.info("Downloading buildings and building parts...")
    raw_buildings = with_retries("buildings", lambda: ox.features.features_from_bbox(bbox_tuple, BUILDING_TAGS),
                                 attempts, base_delay)
    LOG.info("Downloading highways, railways and bridges...")
    raw_transport = with_retries("transport", lambda: ox.features.features_from_bbox(bbox_tuple, TRANSPORT_TAGS),
                                 attempts, base_delay)
    LOG.info("Downloading parks, water and landmarks...")
    raw_environment = with_retries("environment",
                                   lambda: ox.features.features_from_bbox(bbox_tuple, ENVIRONMENT_TAGS),
                                   attempts, base_delay)
    network_seconds = round(time.perf_counter() - started, 1)

    geometry_stats: dict[str, dict[str, int]] = {}

    def prepare(frame: gpd.GeoDataFrame, name: str) -> gpd.GeoDataFrame:
        stats: dict[str, int] = {}
        out = repair_geometries(features_to_frame(frame), stats)
        geometry_stats[name] = stats
        return out

    buildings_all = prepare(raw_buildings, "buildings_source")
    transport = prepare(raw_transport, "transport_source")
    environment = prepare(raw_environment, "environment_source")

    is_part = tag_in(buildings_all, "building:part")
    is_building = tag_in(buildings_all, "building")
    building_polys = polygonal_only(buildings_all[is_building & ~is_part])
    part_polys = polygonal_only(buildings_all[is_part])
    building_points = buildings_all[(is_building | is_part)
                                    & buildings_all.geometry.geom_type.isin(["Point", "MultiPoint"])]

    poly_types = ["Polygon", "MultiPolygon"]
    line_types = ["LineString", "MultiLineString"]
    highway = tag_in(transport, "highway")
    layers: dict[str, gpd.GeoDataFrame] = {
        "buildings": building_polys,
        "building_parts": part_polys,
        "highways": transport[highway & transport.geometry.geom_type.isin(line_types)],
        "highway_areas": transport[highway & transport.geometry.geom_type.isin(poly_types)],
        "railways": transport[tag_in(transport, "railway") & ~highway
                              & transport.geometry.geom_type.isin(line_types + poly_types)],
        "bridges": transport[(tag_in(transport, "man_made", ["bridge"])
                              & transport.geometry.geom_type.isin(poly_types))
                             | (tag_in(transport, "bridge") & transport.geometry.geom_type.isin(line_types))],
        "tunnels": transport[tag_in(transport, "tunnel") & transport.geometry.geom_type.isin(line_types)],
    }

    green = (tag_in(environment, "leisure", ENVIRONMENT_TAGS["leisure"])
             | tag_in(environment, "landuse", ENVIRONMENT_TAGS["landuse"])
             | tag_in(environment, "natural", ["wood", "scrub", "grassland", "heath"]))
    water_area = (tag_in(environment, "natural", ["water"]) | tag_in(environment, "water")
                  | tag_in(environment, "waterway", ["riverbank", "dock"]))
    waterway_line = tag_in(environment, "waterway", ["river", "canal", "stream"])
    landmark = (tag_in(environment, "historic") | tag_in(environment, "tourism")
                | tag_in(environment, "amenity") | tag_in(environment, "leisure", ["stadium"]))
    layers["parks"] = polygonal_only(environment[green & environment.geometry.geom_type.isin(poly_types)])
    layers["water"] = polygonal_only(environment[water_area & environment.geometry.geom_type.isin(poly_types)])
    layers["waterways"] = environment[waterway_line & environment.geometry.geom_type.isin(line_types)]
    stations = transport[tag_in(transport, "railway", ["station"])]
    layers["landmarks"] = pd.concat([environment[landmark], stations], ignore_index=True)

    for label, graph in graphs.items():
        nodes, edges = ox.convert.graph_to_gdfs(graph)
        layers[f"{label}_edges"] = edges.reset_index()
        layers[f"{label}_nodes"] = nodes.reset_index()

    bounds_geom = gpd.GeoSeries([box(*bbox_tuple)], crs=source_crs).to_crs(target_crs).iloc[0]
    origin = cfg["coordinate_system"]["local_origin"]
    transformer = Transformer.from_crs(source_crs, target_crs, always_xy=True)
    origin_easting, origin_northing = transformer.transform(float(origin["longitude"]), float(origin["latitude"]))

    projected_gpkg = PROCESSED_DIR / "newcastle-projected.gpkg"
    if projected_gpkg.exists():
        projected_gpkg.unlink()

    # Buildings and parts are kept whole (not cut) when their representative point is inside
    # the boundary, so no half-buildings appear at the edge. Other layers are clipped.
    keep_whole = {"buildings", "building_parts", "landmarks", "drive_nodes", "walk_nodes"}
    counts: dict[str, int] = {}
    geometry_types: dict[str, dict[str, int]] = {}
    projected_layers: dict[str, gpd.GeoDataFrame] = {}
    for layer_name, source_layer in layers.items():
        if source_layer.empty:
            projected = source_layer
        else:
            projected = gpd.GeoDataFrame(source_layer, geometry="geometry", crs=source_layer.crs or source_crs)
            projected = projected.to_crs(target_crs)
            if layer_name in keep_whole:
                projected = projected[projected.representative_point().within(bounds_geom)]
            else:
                projected = projected.clip(bounds_geom)
            stats: dict[str, int] = {}
            projected = repair_geometries(projected, stats)
            if stats:
                geometry_stats[layer_name] = stats
        projected_layers[layer_name] = projected
        counts[layer_name] = len(projected)
        geometry_types[layer_name] = (projected.geometry.geom_type.value_counts().to_dict()
                                      if not projected.empty else {})
        if not projected.empty:
            sanitise(projected).to_file(projected_gpkg, layer=layer_name, driver="GPKG",
                                        mode="a" if projected_gpkg.exists() else "w")
        write_geojson(projected, PROCESSED_DIR / f"{layer_name}.geojson")
        LOG.info("%-16s %6d features", layer_name, counts[layer_name])

    # --- QA ---
    buildings = projected_layers["buildings"]
    parts = projected_layers["building_parts"]
    parts_in_buildings = 0
    buildings_with_parts = 0
    if not buildings.empty and not parts.empty:
        part_points = gpd.GeoDataFrame(geometry=parts.representative_point(), crs=target_crs)
        joined = gpd.sjoin(part_points, buildings[["geometry"]], predicate="within", how="inner")
        parts_in_buildings = int(joined.index.nunique())
        buildings_with_parts = int(joined["index_right"].nunique())

    def full_coverage(frame: gpd.GeoDataFrame) -> dict[str, Any]:
        cov = coverage(frame, BUILDING_KEY_TAGS)
        any_roof = (has(frame, "roof:shape") | has(frame, "roof:height") | has(frame, "roof:levels")
                    | has(frame, "roof:material") | has(frame, "roof:colour"))
        any_material = (has(frame, "building:material") | has(frame, "building:colour")
                        | has(frame, "roof:material") | has(frame, "roof:colour"))
        any_height = has(frame, "height") | has(frame, "building:levels")
        total = len(frame) or 1
        cov["_summary"] = {
            "total": len(frame),
            "explicit_height_percent": round(100 * int(has(frame, "height").sum()) / total, 1),
            "height_or_levels_percent": round(100 * int(any_height.sum()) / total, 1),
            "no_height_information_percent": round(100 * int((~any_height).sum()) / total, 1),
            "any_roof_tag_percent": round(100 * int(any_roof.sum()) / total, 1),
            "any_material_or_colour_percent": round(100 * int(any_material.sum()) / total, 1),
        }
        return cov

    road_cov = coverage(projected_layers["highways"],
                        ["name", "lanes", "width", "maxspeed", "oneway", "surface", "bridge", "tunnel",
                         "layer", "access", "sidewalk"])
    empty_layers = [name for name, count in counts.items() if count == 0]
    file_sizes = {p.name: p.stat().st_size for p in sorted(PROCESSED_DIR.glob("*"))
                  if p.suffix in (".geojson", ".gpkg")}

    origin_check: dict[str, Any] = {}
    landmarks = projected_layers["landmarks"]
    if not landmarks.empty and "name" in landmarks.columns:
        monument = landmarks[landmarks["name"].fillna("").str.contains("Grey's Monument|Earl Grey", regex=True)]
        if not monument.empty:
            point = monument.geometry.iloc[0].representative_point()
            origin_check = {
                "osm_feature": str(monument["osm_key"].iloc[0]),
                "osm_easting": round(point.x, 2), "osm_northing": round(point.y, 2),
                "offset_from_config_origin_m": round(math.hypot(point.x - origin_easting,
                                                                point.y - origin_northing), 2),
            }

    retrieved_at = datetime.now(timezone.utc).isoformat()
    qa = {
        "generated_at": retrieved_at,
        "network_seconds": network_seconds,
        "counts": counts,
        "geometry_types": geometry_types,
        "geometry_repairs": geometry_stats,
        "empty_layers": empty_layers,
        "unused_building_point_features": len(building_points),
        "building_tag_coverage": full_coverage(buildings),
        "building_part_tag_coverage": full_coverage(parts),
        "building_parts": {
            "parts_inside_a_building_outline": parts_in_buildings,
            "buildings_with_parts": buildings_with_parts,
            "orphan_parts": len(parts) - parts_in_buildings,
        },
        "highway_tag_coverage": road_cov,
        "origin_check": origin_check,
        "file_sizes_bytes": file_sizes,
    }
    (PROCESSED_DIR / "qa_report.json").write_text(json.dumps(qa, indent=2, default=str), encoding="utf-8")
    write_markdown_report(qa, PROCESSED_DIR / "qa_report.md")

    manifest = {
        "dataset": "TYNE CITY Newcastle core",
        "config": cfg["name"],
        "source": "© OpenStreetMap contributors",
        "source_url": "https://www.openstreetmap.org/copyright",
        "overpass_endpoint": ox.settings.overpass_url,
        "license": "ODbL-1.0",
        "retrieved_at": retrieved_at,
        "osmnx_version": ox.__version__,
        "geopandas_version": gpd.__version__,
        "shapely_version": shapely.__version__,
        "source_crs": source_crs,
        "projected_crs": target_crs,
        "bbox": bbox,
        "counts": counts,
        "projected_geopackage": projected_gpkg.name if projected_gpkg.exists() else None,
        "geojson_outputs": [f"{name}.geojson" for name in counts],
        "local_origin": {
            "name": origin["name"],
            "latitude": float(origin["latitude"]),
            "longitude": float(origin["longitude"]),
            "easting": origin_easting,
            "northing": origin_northing,
        },
        "threejs_axes": cfg["coordinate_system"]["threejs_axes"],
        "scale": float(cfg["coordinate_system"].get("scale", 1.0)),
        "units": cfg["coordinate_system"]["units"],
        "notes": [
            "Buildings and building parts are separate layers; parts are not merged into outlines.",
            "Buildings/parts are kept whole when their representative point is inside the bbox; other layers are clipped.",
            "Navigation graphs are unsimplified: each edge corresponds to one OSM way segment.",
            "GeoJSON outputs use EPSG:4326; the GeoPackage stores projected EPSG:27700 geometries.",
            "No estimated values are written at this stage; heights are resolved in build_runtime_map.py.",
            "Derived OSM database content remains subject to ODbL obligations.",
        ],
    }
    (PROCESSED_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    LOG.info("Extraction complete in %.1fs: %s", time.perf_counter() - started, PROCESSED_DIR)
    return 0


def write_markdown_report(qa: dict[str, Any], path: Path) -> None:
    lines = ["# OSM extraction QA report", "", f"Generated: {qa['generated_at']}", "",
             "## Feature counts", "", "| Layer | Count | Geometry types |", "|---|---:|---|"]
    for name, count in qa["counts"].items():
        types = ", ".join(f"{k}: {v}" for k, v in qa["geometry_types"].get(name, {}).items())
        lines.append(f"| {name} | {count} | {types} |")
    lines += ["", f"Empty layers: {', '.join(qa['empty_layers']) or 'none'}", "",
              "## Geometry repairs", "", "```", json.dumps(qa["geometry_repairs"], indent=2), "```", ""]
    for label in ("building_tag_coverage", "building_part_tag_coverage"):
        cov = qa[label]
        lines += [f"## {label.replace('_', ' ').capitalize()}", "",
                  "```", json.dumps(cov.pop("_summary"), indent=2), "```", "",
                  "| Tag | Count | % |", "|---|---:|---:|"]
        lines += [f"| `{tag}` | {v['count']} | {v['percent']} |" for tag, v in cov.items()]
        lines.append("")
    lines += ["## Building parts", "", "```", json.dumps(qa["building_parts"], indent=2), "```", "",
              "## Highway tag coverage", "", "| Tag | Count | % |", "|---|---:|---:|"]
    lines += [f"| `{tag}` | {v['count']} | {v['percent']} |" for tag, v in qa["highway_tag_coverage"].items()]
    lines += ["", "## Origin check", "", "```", json.dumps(qa["origin_check"], indent=2), "```", "",
              "## Output file sizes", "", "| File | Bytes |", "|---|---:|"]
    lines += [f"| {name} | {size:,} |" for name, size in qa["file_sizes_bytes"].items()]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    raise SystemExit(main())
