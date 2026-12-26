"""The sample master data a new PC starts from must price what its own mapping rules measure."""

import json
from pathlib import Path

from core.quote_engine.machining import PRICE_ITEMS as MACHINING_PRICE_ITEMS

SAMPLE = Path(__file__).parents[1] / "backend/config/sample_master.json"


def test_sample_prices_every_rule_and_punched_hole() -> None:
    data = json.loads(SAMPLE.read_text("utf-8"))
    items = {p["item_code"] for p in data["price_items"]} | {
        p["item_code"] for p in MACHINING_PRICE_ITEMS
    }
    for rule in data["process_rules"]:
        assert {rule["labor_item_code"], rule["machine_item_code"]} <= items, rule["rule_code"]
    # holes up to PUNCH_MAX_DIA leave the cutting length, so a punch rule must price them
    if any(m["rule_type"] == "PUNCH_MAX_DIA" for m in data["mapping_rules"]):
        assert "punch_hole_count" in {r["input_metric"] for r in data["process_rules"]}
