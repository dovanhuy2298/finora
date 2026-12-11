import { Global, Module } from '@nestjs/common';

// The api's notion of "now". Production always uses the system clock; the test harness overrides the
// CLOCK provider with a settable fake (there is no header, env var or endpoint that moves it).

export const CLOCK = Symbol('CLOCK');

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

@Global()
@Module({ providers: [{ provide: CLOCK, useValue: systemClock }], exports: [CLOCK] })
export class ClockModule {}
