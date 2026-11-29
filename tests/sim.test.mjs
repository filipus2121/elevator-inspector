import assert from "node:assert/strict";
import { ElevatorSim } from "../src/sim.js";
import { ELEVATOR } from "../src/config.js";

function run(sim, seconds) {
  for (let t = 0; t < seconds; t += 0.01) sim.tick(0.01);
}
function runUntil(sim, predicate, maxSeconds = 30) {
  for (let t = 0; t < maxSeconds; t += 0.01) {
    sim.tick(0.01);
    if (predicate()) return true;
  }
  return false;
}

// 1) Обычная поездка 1 -> 5: точная остановка и открытие дверей
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.registerCarCall(5);
  assert.ok(runUntil(sim, () => sim.door > 0.9), "двери должны открыться после прибытия в течение 30 с");
  assert.equal(sim.nearestFloor(), 5, "кабина должна прибыть на 5-й этаж");
  assert.ok(Math.abs(sim.carPosM - sim.floorPosM(5)) < 0.005, "точная остановка в пределах 5 мм");
  assert.ok(sim.door > 0.9, "двери должны открыться по прибытии");
  assert.ok(sim.starts >= 1 && sim.distanceM > 10, "счётчики пусков и пробега работают");
  console.log("✓ поездка 1→5, точная остановка, двери открылись");
}

// 2) Треугольник во время движения: цепь безопасности -> аварийная остановка -> доводка
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.registerCarCall(9);
  run(sim, 4); // на полном ходу
  assert.ok(Math.abs(sim.carVelMps) > 0.5, "кабина на скорости");
  sim.openManualLandingDoor(3);
  run(sim, 3);
  assert.ok(sim.stopped, "кабина обязана встать при разомкнутой цепи безопасности");
  assert.ok(sim.emergencyStops >= 1, "аварийная остановка подсчитана");
  assert.equal(sim.targetFloor, null, "задание сброшено");
  sim.closeManualLandingDoor();
  assert.ok(runUntil(sim, () => sim.atFloorExact() && sim.door > 0.9, 30), "после восстановления цепи — доводка и открытие дверей");
  assert.ok(sim.atFloorExact(), "после восстановления цепи — доводка до этажа");
  assert.ok(sim.door > 0.9, "двери открылись после доводки");
  console.log("✓ треугольник на ходу: стоп → закрыл ДШ → доводка до этажа");
}

// 3) Ревизия: едем только пока держим кнопку, не быстрее ревизионной скорости
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.setRoofInspection(true);
  sim.registerCarCall(7); // должен игнорироваться в ревизии
  run(sim, 3);
  assert.ok(sim.stopped && sim.carPosM === 0, "в ревизии без кнопок стоим");
  sim.roofUpHeld = true;
  let vmax = 0;
  for (let t = 0; t < 4; t += 0.01) { sim.tick(0.01); vmax = Math.max(vmax, Math.abs(sim.carVelMps)); }
  assert.ok(vmax <= ELEVATOR.inspectionSpeedMps + 0.001, `скорость ревизии ограничена (${vmax})`);
  assert.ok(sim.carPosM > 0.8, "кабина поднялась в ревизии");
  sim.roofUpHeld = false;
  run(sim, 2);
  assert.ok(sim.stopped, "отпустил кнопку — встал");
  // концевой выключатель внизу
  sim.roofDownHeld = true;
  run(sim, 12);
  assert.ok(sim.carPosM >= -0.120001, "нижний концевой не пускает ниже");
  sim.roofDownHeld = false;
  console.log("✓ ревизия: удержание кнопки, лимит скорости, концевой");
}

// 4) Снятие питания на ходу: тормоз, после подачи — доводка
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.registerHallCall(6, "down");
  run(sim, 4);
  sim.setPower(false);
  run(sim, 3);
  assert.ok(sim.stopped, "без питания кабина стоит на тормозе");
  sim.setPower(true);
  run(sim, 30);
  assert.ok(sim.atFloorExact(), "после подачи питания кабина доехала до этажа");
  console.log("✓ отключение питания: тормоз → доводка");
}

// 5) Фирменный характер: стук с 1-го, долгое выравнивание и громкий стук на 10-м
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.registerCarCall(10);
  assert.ok(runUntil(sim, () => sim.levelingFloor === 10, 45), "на 10-м должно начаться долгое выравнивание");
  assert.ok(sim.events.some(e => e.kind === "knock1"), "при подъёме с 1-го должен быть характерный стук");
  assert.ok(sim.events.some(e => e.kind === "knock10"), "на 10-м должен быть громкий стук");
  assert.ok(sim.door < 0.1, "во время выравнивания двери закрыты");
  assert.ok(Math.abs(sim.carPosM - sim.floorPosM(10)) > 0.045, "сначала кабина встаёт заметно ниже уровня 10-го");
  run(sim, 5);
  assert.equal(sim.levelingFloor, 10, "через 5 с выравнивание ещё должно идти");
  assert.ok(runUntil(sim, () => sim.door > 0.9, 8), "после ~8 с выравнивания двери открываются");
  assert.ok(Math.abs(sim.carPosM - sim.floorPosM(10)) < 0.002, "в конце выравнивания — точный уровень");
  console.log("✓ характер лифта: стук с 1-го, 8 с выравнивания и БАМ на 10-м");
}

// 6) Сервисная панель кабины: Лифтёр / Спецзагрузка / Удержание дверей / Вентилятор / Запасной
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.setAttendant(true);
  assert.ok(sim.registerHallCall(6, "up"), "в режиме Лифтёр вызов регистрируется");
  run(sim, 4);
  assert.ok(sim.carPosM === 0 && sim.targetFloor === null, "в режиме Лифтёр по одному вызову кабина не едет");
  sim.registerCarCall(6);
  assert.ok(runUntil(sim, () => sim.door > 0.9, 35), "по приказу лифтёра кабина приезжает");
  run(sim, ELEVATOR.doorDwellTimeS + 3);
  assert.ok(sim.door > 0.9, "в режиме Лифтёр двери не закрываются сами");
  sim.setAttendant(false);
  sim.doorCloseCommand();

  const sim2 = new ElevatorSim(ELEVATOR);
  sim2.setSpecialLoad(true);
  assert.equal(sim2.registerHallCall(4, "up"), false, "при Спецзагрузке вызовы с этажей не принимаются");
  sim2.setDoorHold(true);
  sim2.registerCarCall(2);
  assert.ok(runUntil(sim2, () => sim2.door > 0.9, 20), "приказ при Спецзагрузке выполняется");
  run(sim2, ELEVATOR.specialLoadDoorDwellS + 2);
  assert.ok(sim2.door > 0.9, "Удержание дверей не даёт дверям закрыться даже после увеличенной стоянки");
  sim2.setFan(true); sim2.setSpare(true);
  assert.ok(sim2.fanOn && sim2.spareSwitchOn, "Вентилятор и Запасной переключаются");
  console.log("✓ сервисная панель: все пять переключателей работают");
}

// 7) Пассажиры и перегруз: посадка, высадка, блок дверей и пуска
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.registerCarCall(3);
  assert.ok(runUntil(sim, () => sim.door > 0.9), "кабина должна прибыть на 3-й этаж");
  assert.ok(sim.boardPassenger(75, 6), "пассажир садится при открытых дверях");
  assert.equal(sim.loadKg, 75);
  assert.ok(sim.passengersCarried === 0);
  // перегруз: грузим до предела
  for (let i = 0; i < 4; i++) sim.boardPassenger(300, 6);
  assert.equal(sim.loadKg, 75 + 1200);
  assert.ok(sim.overload, "больше 1000 кг — перегруз");
  assert.ok(sim.overloadEvents >= 1, "перегруз записан в паспорт");
  assert.equal(sim.doorCloseCommand(), false, "при перегрузе двери не закроются");
  run(sim, ELEVATOR.doorDwellTimeS + 3);
  assert.ok(sim.door > 0.9, "при перегрузе двери стоят открытыми");
  assert.ok(sim.carPosM === sim.floorPosM(3), "перегруженная кабина не едет");
  // снимаем перегруз: высаживаем на 6-м
  sim.passengers = sim.passengers.filter(p => p.destFloor !== 6);
  sim.loadKg = 0;
  sim._updateOverload();
  assert.ok(!sim.overload, "перегруз снят");
  assert.ok(sim.doorCloseCommand(), "после снятия перегруза двери закрываются");
  assert.ok(runUntil(sim, () => sim.doorState === "closed", 10), "двери закрылись");
  assert.ok(sim.lastDoorCloseS !== null && sim.lastDoorCloseS > 0, "замер времени закрытия записан");
  assert.ok(sim.lastDoorOpenS !== null && sim.lastDoorOpenS > 0, "замер времени открытия записан");
  console.log("✓ пассажиры и перегруз: посадка, блок дверей/пуска, снятие перегруза");
}

// 8) Высадка по этажу, реверс дверей по препятствию, разгон с нагрузкой
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.registerCarCall(4);
  assert.ok(runUntil(sim, () => sim.door > 0.9), "прибытие на 4-й");
  sim.boardPassenger(80, 7);
  sim.boardPassenger(80, 7);
  assert.ok(sim.doorCloseCommand());
  assert.ok(runUntil(sim, () => sim.passengersCarried === 2, 40), "прибытие на 7-й и высадка");
  assert.equal(sim.passengersCarried, 2, "двое пассажиров довезены");
  assert.equal(sim.loadKg, 0, "на 7-м все вышли");

  // реверс: препятствие во время закрытия
  const sim2 = new ElevatorSim(ELEVATOR);
  sim2.registerCarCall(2);
  assert.ok(runUntil(sim2, () => sim2.door > 0.9), "прибытие на 2-й");
  sim2.doorCloseCommand();
  run(sim2, 0.5);
  assert.ok(sim2.doorState === "closing", "двери закрываются");
  sim2.setDoorObstruction(true);
  assert.ok(runUntil(sim2, () => sim2.doorState === "opening", 3), "препятствие даёт реверс");
  assert.ok(sim2.doorReversals >= 1, "реверс записан в паспорт");
  sim2.setDoorObstruction(false);
  assert.ok(runUntil(sim2, () => sim2.doorState === "closed", 15), "после уборки препятствия двери закрылись");

  // нагрузка снижает разгон
  const sim3 = new ElevatorSim(ELEVATOR);
  const aEmpty = sim3.effectiveAcceleration();
  sim3.loadKg = ELEVATOR.ratedLoadKg;
  const aFull = sim3.effectiveAcceleration();
  assert.ok(aFull < aEmpty, "полная кабина разгоняется мягче пустой");
  console.log("✓ высадка, реверс дверей по препятствию, влияние нагрузки на разгон");
}

// 9) Обрыв каната: ОС срабатывает, ловители останавливают кабину, сброс и ремонт
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.registerCarCall(8);
  run(sim, 3); // на ходу вверх
  assert.ok(Math.abs(sim.carVelMps) > 0.3, "кабина на скорости");
  sim.simulateRopeBreak();
  assert.ok(sim.ropeBroken && sim.ropeBreaks === 1, "канат оборван");
  assert.ok(sim.faults.some(f => f.code === "КАН"), "ошибка обрыва записана в журнал");
  assert.ok(runUntil(sim, () => sim.catchersEngaged, 5), "ОС должен сработать и ловители сесть");
  assert.ok(sim.governorTripped && sim.governorTrips === 1, "ОС сработал один раз");
  assert.ok(runUntil(sim, () => sim.stopped, 5), "ловители останавливают кабину");
  assert.ok(!sim.crashed, "с работающими ловителями падения на буфер нет");
  assert.ok(!sim.canRunNormal(), "с оборванным канатом кабина не поедет");
  assert.ok(sim.resetCatchers(), "ловители снимаются в приямке");
  assert.ok(!sim.catchersEngaged && !sim.governorTripped, "ловители сняты, ОС взведён");
  assert.ok(sim.repairRope(), "канат заменён");
  assert.ok(!sim.ropeBroken && sim.carPosM === 0, "после ремонта кабина на 1-м этаже");
  sim.registerCarCall(4);
  assert.ok(runUntil(sim, () => sim.door > 0.9, 30), "после ремонта лифт снова едет");
  sim.clearFaults();
  assert.equal(sim.faults.length, 0, "журнал ошибок сброшен");
  assert.ok(sim.faultCount > 0, "счётчик ошибок сохранён");
  console.log("✓ обрыв каната: ОС → ловители → сброс → ремонт → снова в строю");
}

// 10) ОС отключён лабораторией: кабина падает на буфер
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.setGovernorDisabled(true);
  sim.registerCarCall(6);
  run(sim, 2);
  sim.simulateRopeBreak();
  assert.ok(runUntil(sim, () => sim.crashed, 10), "без ОС кабина должна сесть на буфер");
  assert.ok(sim.carPosM <= ELEVATOR.bufferFloorM + 0.001, "кабина в приямке на буфере");
  assert.ok(sim.carVelMps === 0, "кабина стоит на буфере");
  assert.ok(sim.faults.some(f => f.code === "БУФ"), "падение на буфер записано");
  assert.ok(sim.repairRope(), "ремонт после падения");
  console.log("✓ ОС отключён: падение на буфер приямка");
}

// 11) Контакт ДК, концевые отключены, журнал ошибок
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.setDoorContactFault(true);
  assert.ok(!sim.safetyOk, "разомкнутый контакт ДК размыкает цепь");
  assert.ok(sim.safetyReasons().some(r => r.includes("контакт дверей")), "причина видна в цепи");
  sim.registerCarCall(5);
  run(sim, 3);
  assert.ok(sim.carPosM === 0 && sim.targetFloor === null, "с разомкнутым ДК кабина не поедет");
  sim.setDoorContactFault(false);
  assert.ok(sim.safetyOk, "восстановленный контакт замыкает цепь");
  assert.ok(runUntil(sim, () => sim.door > 0.9, 30), "после ремонта ДК лифт едет");

  // концевые отключены: в ревизии кабина уходит ниже -0.12
  const sim2 = new ElevatorSim(ELEVATOR);
  sim2.setRoofInspection(true);
  sim2.setLimitsDisabled(true);
  sim2.roofDownHeld = true;
  run(sim2, 3);
  assert.ok(sim2.carPosM < -0.12, "без концевых кабина уходит ниже нижнего предела");
  assert.ok(sim2.carPosM >= ELEVATOR.pitFloorM - 0.001, "но не ниже пола приямка");
  sim2.roofDownHeld = false;
  console.log("✓ контакт ДК, отключённые концевые, журнал ошибок");
}

// 12) Пожарный режим (ПОЖ), Независимый (НЕЗ), ручное растормаживание (0 В) и телеметрия
{
  const sim = new ElevatorSim(ELEVATOR);
  sim.registerCarCall(7);
  assert.ok(runUntil(sim, () => sim.door > 0.9, 35), "прибытие на 7-й");
  sim.registerHallCall(9, "down");
  sim.setFireMode(true);
  assert.equal(sim.hallCalls.size, 0, "ПОЖ сбрасывает этажные вызовы");
  assert.ok(runUntil(sim, () => sim.atFloorExact(1) && sim.door > 0.9, 40), "ПОЖ срочно возвращает на 1-й и открывает двери");
  run(sim, ELEVATOR.doorDwellTimeS + 3);
  assert.ok(sim.door > 0.9, "в ПОЖ двери остаются открытыми");
  sim.setFireMode(false);

  // Независимый режим
  sim.setIndependentMode(true);
  sim.registerHallCall(5, "up");
  run(sim, 2);
  assert.equal(sim.hallCalls.size, 0, "в НЕЗ этажные вызовы не копятся");
  sim.setIndependentMode(false);

  // Ручное растормаживание без питания: пустая кабина (1150 кг) легче противовеса (1600 кг) -> едет вверх
  const sim2 = new ElevatorSim(ELEVATOR);
  sim2.carPosM = sim2.floorPosM(3);
  sim2.setPower(false);
  sim2.setManualBrakeRelease(true);
  run(sim2, 3);
  assert.ok(sim2.carPosM > sim2.floorPosM(3) + 0.1, "пустая кабина при растормаживании ползёт вверх к противовесу");
  sim2.setManualBrakeRelease(false);

  // Телеметрия тока и ускорения на ходу
  const sim3 = new ElevatorSim(ELEVATOR);
  sim3.registerCarCall(4);
  run(sim3, 1.5);
  assert.ok(sim3.motorCurrentA > 0, "ток двигателя на ходу ненулевой");
  console.log("✓ ПОЖ, НЕЗ, ручное растормаживание от перевеса и телеметрия");
}

console.log("\nВсе тесты модели лифта пройдены.");
