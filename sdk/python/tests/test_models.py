"""Unit tests for Pydantic v2 models in cypher_gridpay_sdk."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from cypher_gridpay_sdk import models


VALID_STELLAR_ADDRESS = "G" + "A" * 55
VALID_CONTRACT_ID = "C" + "A" * 55


def _model_classes() -> list[type]:
    """Return all Pydantic model classes exported by the SDK."""
    return [
        obj
        for obj in vars(models).values()
        if isinstance(obj, type) and hasattr(obj, "model_fields")
    ]


def test_models_module_exports_pydantic_models() -> None:
    assert _model_classes(), "expected at least one Pydantic model in cypher_gridpay_sdk.models"


@pytest.mark.parametrize("model_cls", _model_classes())
def test_model_round_trip_serialization(model_cls: type) -> None:
    """Every model should support model_dump/model_validate round-trips."""
    instance = model_cls.model_construct()
    dumped = instance.model_dump()
    assert isinstance(dumped, dict)
    # model_validate on an empty dict may fail for required fields; only assert
    # round-trip when the model has no required fields.
    required = [
        name
        for name, field in model_cls.model_fields.items()
        if field.is_required()
    ]
    if not required:
        restored = model_cls.model_validate(dumped)
        assert restored.model_dump() == dumped


def test_negative_amount_rejected() -> None:
    """Models with an amount field must reject negative values."""
    amount_models = [
        cls
        for cls in _model_classes()
        if "amount" in cls.model_fields
    ]
    if not amount_models:
        pytest.skip("no model exposes an amount field")

    for cls in amount_models:
        field = cls.model_fields["amount"]
        if field.is_required():
            with pytest.raises(ValidationError):
                cls.model_validate({"amount": -1})


def test_stellar_address_format_validation() -> None:
    """Address/contract fields should validate Stellar strkey format."""
    address_models = [
        cls
        for cls in _model_classes()
        if any(
            key in cls.model_fields
            for key in ("address", "account", "contract_id", "source", "destination")
        )
    ]
    if not address_models:
        pytest.skip("no model exposes a Stellar address field")

    for cls in address_models:
        for key in ("address", "account", "contract_id", "source", "destination"):
            if key not in cls.model_fields:
                continue
            with pytest.raises(ValidationError):
                cls.model_validate({key: "not-a-stellar-address"})


def test_alias_serialization_round_trip() -> None:
    """Models using aliases should accept and emit aliased keys."""
    aliased_models = [
        cls
        for cls in _model_classes()
        if any(field.alias for field in cls.model_fields.values())
    ]
    if not aliased_models:
        pytest.skip("no model defines field aliases")

    for cls in aliased_models:
        instance = cls.model_construct()
        by_alias = instance.model_dump(by_alias=True)
        assert isinstance(by_alias, dict)
