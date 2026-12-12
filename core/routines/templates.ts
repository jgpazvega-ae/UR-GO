import { BuildCtx, ParamDef, RoutineTemplate } from './types';

const common: ParamDef[] = [
  { key: 'payloadKg', label: 'Payload mass (tool + part)', type: 'number', required: true, min: 0, max: 30, unit: 'kg', help: 'Must match the real load; checked against the rated payload.' },
  { key: 'payloadCogM', label: 'Payload centre of gravity', type: 'vec3', required: true, unit: 'm', help: 'Relative to the tool flange.' },
  { key: 'tcp', label: 'Tool centre point (optional)', type: 'pose', help: 'Leave empty to keep the TCP configured in the installation.' },
  { key: 'speedMs', label: 'Travel speed', type: 'number', default: 0.15, min: 0.01, max: 1, unit: 'm/s', help: 'Clamped to the safe-default cap.' },
  { key: 'accelMs2', label: 'Acceleration', type: 'number', default: 0.4, min: 0.05, max: 3, unit: 'm/s²' },
  { key: 'approachSpeedMs', label: 'Final approach speed', type: 'number', default: 0.05, min: 0.005, max: 0.5, unit: 'm/s' },
  { key: 'approachHeightM', label: 'Approach / retreat height', type: 'number', default: 0.1, min: 0.02, max: 0.5, unit: 'm', help: 'Applied along the BASE frame Z axis (tool pointing down). For other orientations teach explicit approach points.' },
];
const gripper: ParamDef[] = [
  { key: 'gripperOutput', label: 'Gripper digital output', type: 'integer', required: true, min: 0, max: 7, help: 'Standard digital output number.' },
  { key: 'gripperClosedWhenHigh', label: 'Output HIGH closes the gripper', type: 'boolean', default: true },
  { key: 'gripperWaitS', label: 'Gripper settle time', type: 'number', default: 0.5, min: 0.05, max: 5, unit: 's', help: 'Fixed wait. Prefer a sensor feedback input where available.' },
];

const prologue = (c: BuildCtx): string[] => {
  const l: string[] = [];
  if (c.p.tcp) l.push(`set_tcp(${c.pose(c.p.tcp)})`);
  l.push(`set_payload(${c.p.payloadKg}, [${c.p.payloadCogM.join(',')}])`);
  return l;
};
const grip = (c: BuildCtx, close: boolean) => `set_standard_digital_out(${c.p.gripperOutput}, ${(close === c.p.gripperClosedWhenHigh) ? 'True' : 'False'})  # ${close ? 'close' : 'open'} gripper`;

const pickPlace: RoutineTemplate = {
  id: 'pick_place', name: 'Pick and place', category: 'handling',
  description: 'Picks a part at one position and places it at another, N cycles, with approach/retreat moves and a gripper output.',
  params: [
    { key: 'pickPose', label: 'Pick pose', type: 'pose', required: true, help: 'Taught point "@name" or [x,y,z,rx,ry,rz].' },
    { key: 'placePose', label: 'Place pose', type: 'pose', required: true },
    { key: 'homeJoints', label: 'Start/home joints (optional)', type: 'joints' },
    { key: 'cycles', label: 'Number of cycles', type: 'integer', default: 1, min: 1, max: 1000 },
    ...gripper, ...common,
  ],
  build(c) {
    const { p } = c; const h = p.approachHeightM; const v = p.speedMs, a = p.accelMs2, va = p.approachSpeedMs;
    c.warnings.push('Approach/retreat offsets are applied along base Z; check them for your tool orientation.');
    const l = [...prologue(c), grip(c, false), `sleep(${p.gripperWaitS})`];
    if (p.homeJoints) l.push(c.movej(p.homeJoints, 'home'));
    l.push('cycle = 0', `while cycle < ${p.cycles}:`);
    l.push('  ' + c.movel(c.above(p.pickPose, h), v, a, 'above pick'), '  ' + c.movel(p.pickPose, va, a, 'pick (slow)'), '  ' + grip(c, true), `  sleep(${p.gripperWaitS})`, '  ' + c.movel(c.above(p.pickPose, h), va, a, 'retreat'));
    l.push('  ' + c.movel(c.above(p.placePose, h), v, a, 'above place'), '  ' + c.movel(p.placePose, va, a, 'place (slow)'), '  ' + grip(c, false), `  sleep(${p.gripperWaitS})`, '  ' + c.movel(c.above(p.placePose, h), va, a, 'retreat'));
    l.push('  cycle = cycle + 1', 'end', 'textmsg("UR GO pick_place finished")');
    return l;
  },
};

const palletizing: RoutineTemplate = {
  id: 'palletizing', name: 'Palletizing', category: 'handling',
  description: 'Picks parts from a fixed pick position and stacks them on a pallet grid (columns x rows x layers). Fills the pallet once.',
  params: [
    { key: 'pickPose', label: 'Pick pose', type: 'pose', required: true },
    { key: 'palletOriginPose', label: 'First place pose (corner of the pattern)', type: 'pose', required: true },
    { key: 'columns', label: 'Columns (X direction)', type: 'integer', required: true, min: 1, max: 20 },
    { key: 'rows', label: 'Rows (Y direction)', type: 'integer', required: true, min: 1, max: 20 },
    { key: 'layers', label: 'Layers (Z direction)', type: 'integer', default: 1, min: 1, max: 20 },
    { key: 'columnSpacingM', label: 'Column spacing', type: 'number', required: true, min: 0.01, max: 1, unit: 'm' },
    { key: 'rowSpacingM', label: 'Row spacing', type: 'number', required: true, min: 0.01, max: 1, unit: 'm' },
    { key: 'layerHeightM', label: 'Layer height', type: 'number', default: 0.1, min: 0.005, max: 0.5, unit: 'm' },
    ...gripper, ...common,
  ],
  build(c) {
    const { p } = c; const h = p.approachHeightM; const v = p.speedMs, a = p.accelMs2, va = p.approachSpeedMs;
    if (p.columns * p.rows * p.layers > 500) c.warnings.push('More than 500 positions: review the cycle time and program size.');
    c.warnings.push('The pattern axes follow the BASE frame (X columns, Y rows, Z layers). Verify the pallet is aligned with the base frame or teach a feature-based pattern.', 'Approach/retreat offsets are applied along base Z.');
    const l = [...prologue(c), grip(c, false), `sleep(${p.gripperWaitS})`, `origin = ${c.pose(p.palletOriginPose)}`, 'layer = 0', `while layer < ${p.layers}:`, '  row = 0', `  while row < ${p.rows}:`, '    col = 0', `    while col < ${p.columns}:`];
    const I = '      ';
    l.push(I + c.movel(c.above(p.pickPose, h), v, a, 'above pick'), I + c.movel(p.pickPose, va, a, 'pick (slow)'), I + grip(c, true), I + `sleep(${p.gripperWaitS})`, I + c.movel(c.above(p.pickPose, h), va, a, 'retreat'));
    l.push(I + `target = pose_add(origin, p[col * ${p.columnSpacingM}, row * ${p.rowSpacingM}, layer * ${p.layerHeightM}, 0, 0, 0])`);
    l.push(I + `movel(pose_add(target, p[0, 0, ${h}, 0, 0, 0]), a=${c.ca(a)}, v=${c.cv(v)})  # above place`);
    l.push(I + `movel(target, a=${c.ca(a)}, v=${c.cv(va)})  # place (slow)`, I + grip(c, false), I + `sleep(${p.gripperWaitS})`, I + `movel(pose_add(target, p[0, 0, ${h}, 0, 0, 0]), a=${c.ca(a)}, v=${c.cv(va)})  # retreat`);
    l.push('      col = col + 1', '    end', '    row = row + 1', '  end', '  layer = layer + 1', 'end', 'textmsg("UR GO palletizing finished")');
    return l;
  },
};

const screwdriving: RoutineTemplate = {
  id: 'screwdriving', name: 'Screw driving', category: 'assembly',
  description: 'Drives screws at a list of positions: approach, slow descent, screwdriver on, wait for a "done" input or a timeout, retreat. On a failed screw it stops and asks for a person (blocking popup).',
  params: [
    { key: 'screwPoses', label: 'Screw positions', type: 'poselist', required: true, max: 50, help: 'List of poses or taught points "@name".' },
    { key: 'driverOutput', label: 'Screwdriver start output', type: 'integer', required: true, min: 0, max: 7 },
    { key: 'doneInput', label: 'Screwdriver "done / torque OK" input (optional)', type: 'integer', min: 0, max: 7, help: 'If omitted the fixed time below is used.' },
    { key: 'screwTimeS', label: 'Max screwing time (timeout)', type: 'number', default: 3, min: 0.2, max: 30, unit: 's' },
    { key: 'pressDepthM', label: 'Extra depth below the screw pose', type: 'number', default: 0, min: 0, max: 0.02, unit: 'm', help: 'Keep 0 unless the driver is compliant.' },
    ...common,
  ],
  build(c) {
    const { p } = c; const h = p.approachHeightM; const v = p.speedMs, a = p.accelMs2, va = p.approachSpeedMs; const n = p.screwPoses.length;
    c.warnings.push('Check the screwdriver wiring/logic: UR GO assumes OUTPUT HIGH starts the driver' + (p.doneInput !== undefined ? ' and INPUT HIGH means done.' : ' and uses only the fixed time.'), 'Approach/retreat offsets are applied along base Z.');
    const l = [...prologue(c), `set_standard_digital_out(${p.driverOutput}, False)  # driver off`, 'n = 0', `while n < ${n}:`];
    (p.screwPoses as number[][]).forEach((pose, i) => {
      l.push(`  if n == ${i}:`, '    ' + c.movel(c.above(pose, h), v, a, `above screw ${i + 1}`), '    ' + c.movel(pose.map((x, k) => (k === 2 ? x - p.pressDepthM : x)), va, a, `screw ${i + 1} (slow)`), `    set_standard_digital_out(${p.driverOutput}, True)  # driver on`, '    t = 0');
      if (p.doneInput !== undefined) l.push(`    while get_standard_digital_in(${p.doneInput}) == False and t < ${p.screwTimeS}:`, '      sleep(0.05)', '      t = t + 0.05', '    end', `    set_standard_digital_out(${p.driverOutput}, False)  # driver off`, `    if get_standard_digital_in(${p.doneInput}) == False:`, `      popup("Screw ${i + 1}: not confirmed in time. Check the screw and the driver.", title="UR GO", error=True, blocking=True)`, '      halt', '    end');
      else l.push(`    sleep(${p.screwTimeS})`, `    set_standard_digital_out(${p.driverOutput}, False)  # driver off`);
      l.push('    ' + c.movel(c.above(pose, h), va, a, 'retreat'), '  end');
    });
    l.push('  n = n + 1', 'end', 'textmsg("UR GO screwdriving finished")');
    return l;
  },
};

export const TEMPLATES: RoutineTemplate[] = [pickPlace, palletizing, screwdriving];
