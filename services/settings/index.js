import { startService } from '../../shared/service.js';
import router from './routes.js';

await startService('settings', router, 3001);
