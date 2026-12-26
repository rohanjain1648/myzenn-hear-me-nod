import { createRoot } from 'react-dom/client';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/600.css';
import '../index.css';
import { Listener } from './Listener';

createRoot(document.getElementById('root')!).render(<Listener />);
