"""Layer 3 Web E2E declarative registry, context container, and execution helper."""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence

from ..browser_harness import BrowserPool
from ..subpath_server import SubpathServer

VALID_PROPERTIES = frozenset(
    {"state", "transition", "precondition", "postcondition", "invariant", "liveness"}
)


@dataclass
class WebTestContext:
    pool: BrowserPool
    server: SubpathServer
    web_dir: Path
    artifacts_dir: Optional[Path] = None
    manifest_entries: List[Dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class WebTestCase:
    id: str
    tier: int
    features: tuple[int, ...]
    area: str
    properties: tuple[str, ...]
    profile: str
    title: str
    fn: Callable[[WebTestContext], None]

    def to_descriptor(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "layer": "web",
            "tier": self.tier,
            "features": list(self.features),
            "area": self.area,
            "properties": list(self.properties),
            "profile": self.profile,
            "title": self.title,
        }


class WebTestRegistry:
    def __init__(self) -> None:
        self._tests: List[WebTestCase] = []
        self._by_id: Dict[str, WebTestCase] = {}

    def add(
        self,
        *,
        id: str,
        tier: int,
        features: Sequence[int],
        area: str,
        properties: Sequence[str],
        profile: str,
        title: str,
        fn: Callable[[WebTestContext], None],
    ) -> WebTestCase:
        if id in self._by_id:
            raise ValueError(f"Duplicate Layer 3 test id: {id}")
        if tier not in (1, 2, 3, 4):
            raise ValueError(f"{id}: invalid tier {tier}")
        if not features or any(not isinstance(f, int) or f < 1 or f > 40 for f in features):
            raise ValueError(f"{id}: invalid features {features}")
        if not properties or any(p not in VALID_PROPERTIES for p in properties):
            raise ValueError(f"{id}: invalid properties {properties}")
        tc = WebTestCase(
            id=id,
            tier=tier,
            features=tuple(features),
            area=area,
            properties=tuple(properties),
            profile=profile,
            title=title,
            fn=fn,
        )
        self._tests.append(tc)
        self._by_id[id] = tc
        return tc

    def all(self) -> List[WebTestCase]:
        return list(self._tests)

    def get(self, test_id: str) -> Optional[WebTestCase]:
        return self._by_id.get(test_id)

    def filter(
        self,
        *,
        tier: str = "all",
        feature: Optional[int] = None,
        pattern: Optional[str] = None,
    ) -> List[WebTestCase]:
        out: List[WebTestCase] = []
        for t in self._tests:
            if tier != "all" and t.tier != int(tier):
                continue
            if feature is not None and feature not in t.features:
                continue
            if pattern is not None:
                needle = pattern.lower()
                if (
                    needle not in t.id.lower()
                    and needle not in t.title.lower()
                    and needle not in t.area.lower()
                ):
                    continue
            out.append(t)
        return out

    def summary(self, tests: Optional[Sequence[WebTestCase]] = None) -> Dict[str, Any]:
        items = list(self._tests if tests is None else tests)
        by_tier: Dict[str, int] = {"1": 0, "2": 0, "3": 0, "4": 0}
        by_feature: Dict[str, int] = {}
        for t in items:
            by_tier[str(t.tier)] = by_tier.get(str(t.tier), 0) + 1
            for f in t.features:
                k = str(f)
                by_feature[k] = by_feature.get(k, 0) + 1
        return {
            "layer": "web",
            "total": len(items),
            "byTier": by_tier,
            "byFeature": by_feature,
            "tests": [t.to_descriptor() for t in items],
        }


def build_web_registry() -> WebTestRegistry:
    from .area_h_ocarina_audio_pwa import register_area_h_part2
    from .area_h_viewport_controls import register_area_h_part1
    from .tier3_web_combinations import register_tier3_web
    from .tier4_web_scenarios import register_tier4_web

    reg = WebTestRegistry()
    register_area_h_part1(reg)
    register_area_h_part2(reg)
    register_tier3_web(reg)
    register_tier4_web(reg)
    return reg


def execute_web_tests(
    tests: Sequence[WebTestCase],
    ctx: WebTestContext,
) -> Dict[str, Any]:
    results: List[Dict[str, Any]] = []
    passed = 0
    failed = 0
    t_all = time.perf_counter()

    for tc in tests:
        ctx.server.reset_records()
        t0 = time.perf_counter()
        try:
            tc.fn(ctx)
            ms = round((time.perf_counter() - t0) * 1000.0, 2)
            passed += 1
            results.append({"id": tc.id, "tier": tc.tier, "status": "PASS", "ms": ms})
        except Exception as exc:
            ms = round((time.perf_counter() - t0) * 1000.0, 2)
            failed += 1
            reason = str(exc).splitlines()[0] if str(exc) else repr(exc)
            results.append(
                {"id": tc.id, "tier": tc.tier, "status": "FAIL", "ms": ms, "reason": reason}
            )

    return {
        "layer": "web",
        "executed": len(tests),
        "passed": passed,
        "failed": failed,
        "skipped": 0,
        "elapsedMs": round((time.perf_counter() - t_all) * 1000.0, 2),
        "results": results,
    }
