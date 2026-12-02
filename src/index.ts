import { createApp } from './app';
import { config } from './config';

createApp().listen(config.port, () => {
  console.log(`SmartCast API listening on :${config.port}`);
});
