"""Parametric constraint parameter manager: named parameters with expression dependencies.

Each parameter has a name (e.g. "d1"), an expression (e.g. "d2 * 2 + 10"), and a computed
value. Expressions can reference other parameters, forming a DAG (no cycles allowed).
Reuses the safe formula evaluator from core.quote_engine.formula.
"""

from __future__ import annotations

import re
from typing import Any

from core.geometry.errors import GeomError
from core.quote_engine.formula import FormulaError, evaluate, names, parse

MAX_PARAMETERS = 200
NAME_RE = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]{0,31}$")
RESERVED = frozenset({"pi", "e", "min", "max", "ceil", "floor"})


class ParameterError(GeomError):
    def __init__(self, msg: str, details: dict[str, Any] | None = None):
        super().__init__("PARAM_ERROR", msg, 422, details)


def _validate_name(name: str) -> None:
    if not NAME_RE.match(name):
        raise ParameterError(f"매개변수 이름이 올바르지 않습니다: {name}")
    if name in RESERVED:
        raise ParameterError(f"예약어는 매개변수 이름으로 사용할 수 없습니다: {name}")


class ParamTable:
    """Ordered table of named parameters with expressions.

    Usage:
        t = ParamTable()
        t.set("width", "100")
        t.set("height", "width / 2")
        t.set("area", "width * height")
        t.evaluate_all()  # resolves in topological order
        t.value("area")  # -> 5000.0
    """

    def __init__(self) -> None:
        self._params: dict[str, str] = {}  # name -> expression
        self._values: dict[str, float] = {}  # name -> computed value
        self._order: list[str] = []  # insertion order (for display)

    def set(self, name: str, expression: str) -> None:
        _validate_name(name)
        if len(self._params) >= MAX_PARAMETERS and name not in self._params:
            raise ParameterError("매개변수가 너무 많습니다")
        # validate expression syntax
        try:
            parse(expression)
        except FormulaError as e:
            raise ParameterError(f"수식 오류 ({name}): {e}") from None
        # check for self-reference
        deps = names(expression)
        if name in deps:
            raise ParameterError(f"매개변수가 자기 자신을 참조합니다: {name}")
        if name not in self._params:
            self._order.append(name)
        self._params[name] = expression

    def remove(self, name: str) -> None:
        if name not in self._params:
            return
        # check if other params depend on this one
        dependents = [n for n, expr in self._params.items() if n != name and name in names(expr)]
        if dependents:
            raise ParameterError(
                f"다른 매개변수가 참조 중: {', '.join(dependents)}",
                details={"dependents": dependents},
            )
        del self._params[name]
        self._values.pop(name, None)
        self._order.remove(name)

    def rename(self, old_name: str, new_name: str) -> None:
        if old_name not in self._params:
            raise ParameterError(f"없는 매개변수: {old_name}")
        _validate_name(new_name)
        if new_name in self._params:
            raise ParameterError(f"이미 존재하는 이름: {new_name}")
        # update references in other expressions
        expr = self._params.pop(old_name)
        val = self._values.pop(old_name, None)
        idx = self._order.index(old_name)
        self._order[idx] = new_name
        self._params[new_name] = expr
        if val is not None:
            self._values[new_name] = val
        # update references in other params' expressions
        for n in list(self._params):
            if n == new_name:
                continue
            deps = names(self._params[n])
            if old_name in deps:
                self._params[n] = _replace_name(self._params[n], old_name, new_name)

    def evaluate_all(self) -> None:
        """Evaluate all parameters in topological order."""
        order = self._topo_sort()
        env: dict[str, float] = {"pi": 3.141592653589793, "e": 2.718281828459045}
        for name in order:
            expr = self._params[name]
            try:
                result = evaluate(expr, {**env})
                self._values[name] = float(result)
                env[name] = float(result)
            except FormulaError as e:
                raise ParameterError(f"계산 오류 ({name}={expr}): {e}") from None

    def value(self, name: str) -> float:
        if name not in self._values:
            raise ParameterError(f"계산되지 않은 매개변수: {name}")
        return self._values[name]

    def all_values(self) -> dict[str, float]:
        return dict(self._values)

    def to_list(self) -> list[dict[str, Any]]:
        """Serializable list of parameters in display order."""
        return [
            {
                "name": n,
                "expression": self._params[n],
                "value": self._values.get(n),
                "deps": sorted(names(self._params[n]) - RESERVED - {"pi", "e"}),
            }
            for n in self._order
        ]

    def from_list(self, params: list[dict[str, Any]]) -> None:
        """Load from serialized list."""
        self._params.clear()
        self._values.clear()
        self._order.clear()
        for p in params[:MAX_PARAMETERS]:
            name = p["name"]
            expr = p["expression"]
            _validate_name(name)
            try:
                parse(expr)
            except FormulaError as e:
                raise ParameterError(f"수식 오류 ({name}): {e}") from None
            self._params[name] = expr
            self._order.append(name)

    def _topo_sort(self) -> list[str]:
        """Topological sort of parameters by dependency."""
        graph: dict[str, set[str]] = {}
        for name, expr in self._params.items():
            deps = names(expr) & set(self._params)
            graph[name] = deps
        visited: set[str] = set()
        path: set[str] = set()
        order: list[str] = []

        def visit(n: str) -> None:
            if n in path:
                raise ParameterError(f"순환 참조: {n}")
            if n in visited:
                return
            path.add(n)
            for dep in graph.get(n, set()):
                visit(dep)
            path.discard(n)
            visited.add(n)
            order.append(n)

        for name in self._params:
            visit(name)
        return order


def _replace_name(expr: str, old: str, new: str) -> str:
    """Replace a variable name in an expression (whole-word only)."""
    return re.sub(rf"\b{re.escape(old)}\b", new, expr)


def link_constraints(constraints: list[dict[str, Any]], params: ParamTable) -> list[dict[str, Any]]:
    """Replace parameter references in constraint values with computed values.

    If a constraint's value is a string starting with '=', it's treated as a
    parameter reference (e.g. "=d1" or "=d1 + 5").
    """
    params.evaluate_all()
    env = params.all_values()
    env["pi"] = 3.141592653589793
    env["e"] = 2.718281828459045
    out: list[dict[str, Any]] = []
    for c in constraints:
        c2 = dict(c)
        v = c2.get("value")
        if isinstance(v, str) and v.startswith("="):
            expr = v[1:]
            try:
                result = evaluate(expr, env)
                c2["value"] = float(result)
            except FormulaError as e:
                raise ParameterError(
                    f"구속 값 수식 오류: {v} → {e}",
                    details={"expression": v},
                ) from None
        out.append(c2)
    return out
