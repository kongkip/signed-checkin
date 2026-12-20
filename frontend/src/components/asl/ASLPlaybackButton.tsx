/**
 * Compatibility alias for the compact icon trigger. New code should import
 * ASLTrigger directly; ASLPlaybackButton no longer renders text labels.
 */
export { ASLTrigger as ASLPlaybackButton, aslEntryPresentation } from './ASLTrigger';
export type { ASLTriggerProps as ASLPlaybackButtonProps } from './ASLTrigger';
export type { ASLBadgeTone, ASLPlaybackSource } from './ASLTrigger';
