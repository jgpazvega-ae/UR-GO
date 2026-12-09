import { InstallationInfo } from '../../robot/installation/installation';
import { ModelFamily } from '../../shared/models/robot';
import { ProgramModel } from '../../robot/program/urscript';
import { norm, r2 } from './stats';

export interface InstallationFinding { id: string; severity: 'info' | 'verify' | 'warning'; title: string; detail: string; requiresPhysicalVerification: boolean; basis: string }
export interface InstallationReview {
  findings: InstallationFinding[];
  availableInputs: string[];
  missingInputs: string[];
  disclaimer: string;
}

/** Nominal rated payload per model (UR product specifications). Used only to ask for verification. */
export const RATED_PAYLOAD_KG: Partial<Record<ModelFamily, number>> = { UR3e: 3, UR5e: 5, UR10e: 12.5, UR16e: 16, UR20: 20, UR30: 30 };

export interface InstallationInput {
  model?: ModelFamily | null;
  rtdePayloadKg?: number | null;
  rtdeCogM?: number[] | null;
  installation?: InstallationInfo | null;
  program?: ProgramModel | null;
}

export const INSTALLATION_DISCLAIMER = 'These are consistency checks on incomplete software information. A physical configuration is never declared wrong from software data alone: verify against the real tool, workpiece, mounting and the robot manual.';

export function reviewInstallation(inp: InstallationInput): InstallationReview {
  const F: InstallationFinding[] = []; const have: string[] = []; const miss: string[] = [];
  const add = (f: InstallationFinding) => F.push(f);
  const mass = inp.rtdePayloadKg ?? undefined; const cog = inp.rtdeCogM ?? undefined;

  if (mass !== undefined && mass !== null) have.push('Active payload mass (RTDE)'); else miss.push('Active payload mass');
  if (cog) have.push('Active payload COG (RTDE)'); else miss.push('Active payload center of gravity');
  if (inp.installation) have.push('Imported installation data'); else miss.push('Installation data (TCP list, payload list, features, mounting)');
  if (inp.program) have.push('Program text (set_tcp / set_payload calls)');
  miss.push('Safety configuration (not accessible; UR GO never reads or changes it)');

  if (mass === 0) add({ id: 'payload-zero', severity: 'verify', title: 'Active payload mass is 0 kg', detail: 'If a tool or workpiece is mounted, the configured payload should be verified against the actual tool and workpiece combination.', requiresPhysicalVerification: true, basis: 'RTDE payload' });
  const rated = inp.model ? RATED_PAYLOAD_KG[inp.model] : undefined;
  if (mass !== undefined && rated !== undefined && mass > rated) add({ id: 'payload-over-rated', severity: 'warning', title: `Active payload (${r2(mass)} kg) exceeds the nominal rated payload of ${inp.model} (${rated} kg)`, detail: 'Verify the real tool + workpiece mass and consult the robot specification (payload may depend on center of gravity distance).', requiresPhysicalVerification: true, basis: 'RTDE payload + model nominal payload' });
  if (cog && mass && mass > 0) {
    if (norm(cog) < 1e-6) add({ id: 'cog-origin', severity: 'verify', title: 'Payload center of gravity is exactly at the flange origin', detail: 'A real tool rarely has its COG exactly at the flange origin. The configured COG should be verified.', requiresPhysicalVerification: true, basis: 'RTDE payload_cog' });
    if (norm(cog) > 0.3) add({ id: 'cog-far', severity: 'verify', title: `Payload COG is ${r2(norm(cog) * 1000)} mm from the flange`, detail: 'A large COG offset strongly affects joint loads; verify the COG value and the tool geometry.', requiresPhysicalVerification: true, basis: 'RTDE payload_cog' });
  }

  const inst = inp.installation;
  if (inst) {
    const activeP = inst.payloads?.find((p) => p.active);
    if (activeP && mass !== undefined && mass !== null && Math.abs(activeP.massKg - mass) > 0.2) add({ id: 'payload-mismatch', severity: 'verify', title: 'Imported installation payload differs from the controller\'s active payload', detail: `Imported "${activeP.name}" = ${r2(activeP.massKg)} kg, controller active payload = ${r2(mass)} kg. The imported file may be outdated or a different payload may be active at runtime.`, requiresPhysicalVerification: true, basis: 'installation import vs RTDE payload' });
    for (const t of inst.tcps ?? []) {
      const off = norm(t.pose.slice(0, 3));
      if (t.pose.every((v) => v === 0) && inst.toolDescription) add({ id: `tcp-zero-${t.name}`, severity: 'verify', title: `TCP "${t.name}" is at the flange origin although a tool is described`, detail: 'The TCP definition should be verified against the physical tool.', requiresPhysicalVerification: true, basis: 'installation import' });
      if (off > 0.5) add({ id: `tcp-far-${t.name}`, severity: 'verify', title: `TCP "${t.name}" is ${r2(off * 1000)} mm from the flange`, detail: 'Unusually long TCP offset; verify the tool geometry and measurement.', requiresPhysicalVerification: true, basis: 'installation import' });
    }
    if (!inst.mounting) miss.push('Mounting orientation (affects gravity compensation)');
    if (!inst.features?.length) miss.push('Feature definitions');
    if (inst.notes) add({ id: 'notes', severity: 'info', title: 'Installation notes were provided', detail: inst.notes, requiresPhysicalVerification: false, basis: 'installation import' });
  }

  if (inp.program) {
    const sp = inp.program.statements.filter((s) => s.type === 'set_payload');
    const hasMotion = inp.program.statements.some((s) => s.type === 'motion');
    if (hasMotion && !sp.length) add({ id: 'no-set-payload', severity: 'info', title: 'The program text never calls set_payload', detail: 'The program relies on the installation\'s default payload. If the load changes (pick/release), consider whether payload changes are handled.', requiresPhysicalVerification: false, basis: 'program text' });
    const masses = [...new Set(sp.map((s) => (s as { value?: number }).value).filter((v): v is number => v !== undefined))];
    if (masses.length > 1) add({ id: 'multi-payload', severity: 'info', title: `The program sets ${masses.length} different payload masses (${masses.map(r2).join(', ')} kg)`, detail: 'Verify each value matches the physical tool/workpiece state at that point in the program.', requiresPhysicalVerification: true, basis: 'program text' });
    if (mass !== undefined && masses.length === 1 && Math.abs(masses[0] - (mass ?? 0)) > 0.2 && sp.length) add({ id: 'program-vs-active', severity: 'info', title: 'Payload set in the program differs from the currently active payload', detail: `Program sets ${r2(masses[0])} kg; controller currently reports ${r2(mass)} kg. This can be normal depending on the program position.`, requiresPhysicalVerification: false, basis: 'program text vs RTDE' });
  }

  if (!F.length) add({ id: 'none', severity: 'info', title: 'No inconsistencies identified in the available data', detail: 'This does not confirm that the installation is correct; much of the configuration is not visible to UR GO.', requiresPhysicalVerification: false, basis: 'all available inputs' });
  return { findings: F, availableInputs: have, missingInputs: [...new Set(miss)], disclaimer: INSTALLATION_DISCLAIMER };
}
