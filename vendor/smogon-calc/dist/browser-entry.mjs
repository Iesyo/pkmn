import calculator from "./browser.mjs";
import { install } from "../champions-md-runtime.mjs";
install(calculator);

export const {
  calculate,
  Move,
  Pokemon,
  calcStat,
  Field,
  Side,
  Result,
  Generations,
  toID,
  ABILITIES,
  ITEMS,
  MEGA_STONES,
  MOVES,
  SPECIES,
  NATURES,
  TYPE_CHART,
  STATS,
  Stats,
} = calculator;

export default calculator;
