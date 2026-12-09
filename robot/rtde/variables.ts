/**
 * Candidate RTDE output variables. The client NEVER assumes they exist: the controller replies NOT_FOUND for
 * variables its software version does not provide, and those are dropped (and reported as "unavailable").
 * Names follow the RTDE Guide "Possible Output Data" table.
 */
export interface VariableDef { name: string; category: 'robot' | 'motion' | 'application' | 'system'; label: string }

export const CANDIDATE_OUTPUTS: VariableDef[] = [
  { name: 'timestamp', category: 'system', label: 'Controller time since start (s)' },
  { name: 'robot_mode', category: 'robot', label: 'Robot mode' },
  { name: 'safety_mode', category: 'robot', label: 'Safety mode' },
  { name: 'safety_status', category: 'robot', label: 'Safety status' },
  { name: 'runtime_state', category: 'robot', label: 'Program runtime state' },
  { name: 'robot_status_bits', category: 'robot', label: 'Robot status bits' },
  { name: 'safety_status_bits', category: 'robot', label: 'Safety status bits' },
  { name: 'actual_q', category: 'motion', label: 'Actual joint positions (rad)' },
  { name: 'target_q', category: 'motion', label: 'Target joint positions (rad)' },
  { name: 'actual_qd', category: 'motion', label: 'Actual joint velocities (rad/s)' },
  { name: 'actual_TCP_pose', category: 'motion', label: 'Actual TCP pose' },
  { name: 'target_TCP_pose', category: 'motion', label: 'Target TCP pose' },
  { name: 'actual_TCP_speed', category: 'motion', label: 'Actual TCP speed' },
  { name: 'actual_TCP_force', category: 'motion', label: 'Generalized TCP force (N, Nm)' },
  { name: 'actual_current', category: 'motion', label: 'Joint currents (A)' },
  { name: 'joint_temperatures', category: 'system', label: 'Joint temperatures (C)' },
  { name: 'joint_mode', category: 'system', label: 'Joint modes' },
  { name: 'speed_scaling', category: 'application', label: 'Speed scaling' },
  { name: 'target_speed_fraction', category: 'application', label: 'Target speed fraction' },
  { name: 'payload', category: 'application', label: 'Active payload mass (kg)' },
  { name: 'payload_cog', category: 'application', label: 'Active payload center of gravity (m)' },
  { name: 'actual_main_voltage', category: 'system', label: 'Main voltage (V)' },
  { name: 'actual_robot_voltage', category: 'system', label: 'Robot voltage (V)' },
  { name: 'actual_robot_current', category: 'system', label: 'Robot current (A)' },
  { name: 'actual_digital_input_bits', category: 'system', label: 'Digital inputs' },
  { name: 'actual_digital_output_bits', category: 'system', label: 'Digital outputs' },
  { name: 'tool_mode', category: 'system', label: 'Tool mode' },
];
