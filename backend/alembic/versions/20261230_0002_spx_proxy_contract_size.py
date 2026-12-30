"""Rescale saved SPX values that were worked out from SPY options.

Yahoo has no SPX options, so SPY's are shown at ten times the price. Each contract was still
counted at full size, which made every dollar value ten times too large. Values from other symbols
and providers were right and only get the new version label, so history stays one series.
"""

from __future__ import annotations

from alembic import op

revision = "20261230_0002"
down_revision = "20260323_0001"
branch_labels = None
depends_on = None

OLD_VERSION = "sticky_iv_delta_scenarios_v1"
NEW_VERSION = "sticky_iv_delta_scenarios_v2"
PROXY = "provider = 'yfinance' AND symbol = 'SPX'"
REGIME = "CASE WHEN net_gex < -1e9 THEN -1.0 WHEN net_gex > 1e9 THEN 1.0 ELSE 0.0 END"


def _convert(factor: str, old_version: str, new_version: str) -> None:
    op.execute(
        f"UPDATE gex_by_strike_points SET gex_value = gex_value * {factor} "
        f"WHERE snapshot_id IN (SELECT id FROM gex_snapshots WHERE {PROXY})"
    )
    op.execute(
        f"UPDATE gex_snapshots SET net_gex = net_gex * {factor}, "
        f"total_call_gex = total_call_gex * {factor}, total_put_gex = total_put_gex * {factor} "
        f"WHERE {PROXY}"
    )
    if op.get_bind().dialect.name == "sqlite":
        op.execute(
            "UPDATE gex_snapshots SET metrics = json_set(metrics, '$.gex_billions', net_gex / 1e9, "
            f"'$.regime_code', {REGIME}) WHERE {PROXY} "
            "AND json_extract(metrics, '$.gex_billions') IS NOT NULL"
        )
        op.execute(
            f"UPDATE gex_snapshots SET metrics = json_set(metrics, '$.calculation_version', '{new_version}') "
            f"WHERE json_extract(metrics, '$.calculation_version') = '{old_version}'"
        )
    else:
        op.execute(
            "UPDATE gex_snapshots SET metrics = metrics || jsonb_build_object("
            f"'gex_billions', net_gex / 1e9, 'regime_code', {REGIME}) WHERE {PROXY} "
            "AND metrics ->> 'gex_billions' IS NOT NULL"
        )
        op.execute(
            "UPDATE gex_snapshots SET metrics = metrics || "
            f"jsonb_build_object('calculation_version', '{new_version}'::text) "
            f"WHERE metrics ->> 'calculation_version' = '{old_version}'"
        )


def upgrade() -> None:
    _convert("0.1", OLD_VERSION, NEW_VERSION)


def downgrade() -> None:
    _convert("10.0", NEW_VERSION, OLD_VERSION)
