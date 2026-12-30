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


def _convert(factor: str, old_version: str, new_version: str, *, rescaled: bool) -> None:
    """Rescale one direction. Rows changed on the way up are marked, so both ways hit each row once."""
    sqlite = op.get_bind().dialect.name == "sqlite"

    def read(key: str) -> str:
        return f"json_extract(metrics, '$.{key}')" if sqlite else f"metrics ->> '{key}'"

    def write(key: str, value: str) -> str:
        if sqlite:
            return f"json_set(metrics, '$.{key}', {value})"
        return f"metrics || jsonb_build_object('{key}', {value})"

    correct = (
        f"(COALESCE({read('calculation_version')}, '') = '{NEW_VERSION}' "
        f"OR {read('contract_size_rescaled')} IS NOT NULL)"
    )
    scope = f"{PROXY} AND {correct if rescaled else 'NOT ' + correct}"
    net = f"net_gex * {factor}"
    regime = f"CASE WHEN {net} < -1e9 THEN -1.0 WHEN {net} > 1e9 THEN 1.0 ELSE 0.0 END"

    op.execute(
        f"UPDATE gex_by_strike_points SET gex_value = gex_value * {factor} "
        f"WHERE snapshot_id IN (SELECT id FROM gex_snapshots WHERE {scope})"
    )
    for key, value in (("gex_billions", f"{net} / 1e9"), ("regime_code", regime)):
        op.execute(
            f"UPDATE gex_snapshots SET metrics = {write(key, value)} "
            f"WHERE {scope} AND {read(key)} IS NOT NULL"
        )
    if rescaled:
        mark = (
            "json_remove(metrics, '$.contract_size_rescaled')"
            if sqlite
            else "metrics - 'contract_size_rescaled'"
        )
    else:
        mark = write("contract_size_rescaled", "1")
    op.execute(
        f"UPDATE gex_snapshots SET net_gex = {net}, total_call_gex = total_call_gex * {factor}, "
        f"total_put_gex = total_put_gex * {factor}, metrics = {mark} WHERE {scope}"
    )
    label = f"'{new_version}'" if sqlite else f"'{new_version}'::text"
    op.execute(
        f"UPDATE gex_snapshots SET metrics = {write('calculation_version', label)} "
        f"WHERE {read('calculation_version')} = '{old_version}'"
    )


def upgrade() -> None:
    _convert("0.1", OLD_VERSION, NEW_VERSION, rescaled=False)


def downgrade() -> None:
    _convert("10.0", NEW_VERSION, OLD_VERSION, rescaled=True)
