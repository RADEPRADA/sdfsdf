const express = require('express');
const session = require('express-session');
const bcrypt = require('bcrypt');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const bodyParser = require('body-parser');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.static('public'));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(session({
    secret: 'cinema-secret-key',
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false }
}));

// Подключение к SQLite
const db = new sqlite3.Database('./cinema.db', sqlite3.OPEN_READWRITE, (err) => {
    if (err) {
        console.error('Ошибка подключения к БД:', err);
    } else {
        console.log('Подключено к SQLite базе данных');
        
        // Добавляем поля в таблицу users
        db.run("ALTER TABLE users ADD COLUMN avatar_url TEXT", (err) => {
            if (err && !err.message.includes('duplicate column name')) {
                console.log('Поле avatar_url уже существует');
            } else if (!err) {
                console.log('✅ Добавлено поле avatar_url');
            }
        });
        
        db.run("ALTER TABLE users ADD COLUMN bio TEXT", (err) => {
            if (err && !err.message.includes('duplicate column name')) {
                console.log('Поле bio уже существует');
            } else if (!err) {
                console.log('✅ Добавлено поле bio');
            }
        });
        
        // Создание таблицы заявок
        db.run(`
            CREATE TABLE IF NOT EXISTS requests (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                phone TEXT NOT NULL,
                messenger TEXT NOT NULL,
                messenger_contact TEXT NOT NULL,
                material_id INTEGER NOT NULL,
                volume REAL NOT NULL,
                client_type TEXT NOT NULL,
                comment TEXT,
                status TEXT DEFAULT 'active',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (material_id) REFERENCES movies(id)
            )
        `, (err) => {
            if (err) {
                console.log('Ошибка создания таблицы requests:', err.message);
            } else {
                console.log('✅ Таблица requests готова');
            }
        });
    }
});

// Helper functions
const dbAll = (sql, params = []) => {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
};

const dbRun = (sql, params = []) => {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) {
            if (err) reject(err);
            else resolve({ id: this.lastID, changes: this.changes });
        });
    });
};

const dbGet = (sql, params = []) => {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
};

// Middleware
const isAuthenticated = (req, res, next) => {
    if (req.session.user) {
        next();
    } else {
        res.status(401).json({ error: 'Не авторизован' });
    }
};

const isAdmin = (req, res, next) => {
    if (req.session.user && req.session.user.role === 'admin') {
        next();
    } else {
        res.status(403).json({ error: 'Доступ запрещен' });
    }
};

// ========== СТРАНИЦЫ ==========
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'views/index.html')));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'views/login.html')));
app.get('/register', (req, res) => res.sendFile(path.join(__dirname, 'views/register.html')));
app.get('/schedule', (req, res) => res.sendFile(path.join(__dirname, 'views/schedule.html')));
app.get('/reviews-page', (req, res) => res.sendFile(path.join(__dirname, 'views/reviews.html')));
app.get('/movies-page', (req, res) => res.sendFile(path.join(__dirname, 'views/movies.html')));
app.get('/admin', isAdmin, (req, res) => res.sendFile(path.join(__dirname, 'views/admin.html')));
app.get('/profile', isAuthenticated, (req, res) => res.sendFile(path.join(__dirname, 'views/profile.html')));
app.get('/request', (req, res) => res.sendFile(path.join(__dirname, 'views/request.html')));

// ========== API ФИЛЬМЫ ==========
app.get('/movies', async (req, res) => {
    try {
        const movies = await dbAll(`
            SELECT movies.*, genres.name as genre_name 
            FROM movies 
            LEFT JOIN genres ON movies.genre_id = genres.id
            WHERE movies.title IS NOT NULL AND movies.title != '' AND movies.title != 'Фильтр'
            ORDER BY movies.id
        `);
        res.json(movies);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/genres', async (req, res) => {
    try {
        const genres = await dbAll('SELECT * FROM genres ORDER BY name');
        res.json(genres);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========== API ОТЗЫВЫ (ВАЖНО - ЭТОТ МАРШРУТ ДОЛЖЕН БЫТЬ ПРАВИЛЬНЫМ) ==========
app.get('/reviews', async (req, res) => {
    try {
        console.log('Запрос всех отзывов');
        const reviews = await dbAll(`
            SELECT r.*, u.username, u.avatar_url, m.title as movie_title
            FROM reviews r
            JOIN users u ON r.user_id = u.id
            LEFT JOIN movies m ON r.movie_id = m.id
            ORDER BY r.created_at DESC
            LIMIT 100
        `);
        console.log(`Найдено отзывов: ${reviews.length}`);
        res.json(reviews);
    } catch (err) {
        console.error('Ошибка загрузки отзывов:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/reviews/:movieId', async (req, res) => {
    try {
        const movieId = req.params.movieId;
        console.log(`Запрос отзывов для фильма ${movieId}`);
        const reviews = await dbAll(`
            SELECT r.*, u.username, u.avatar_url 
            FROM reviews r
            JOIN users u ON r.user_id = u.id
            WHERE r.movie_id = ?
            ORDER BY r.created_at DESC
        `, [movieId]);
        res.json(reviews);
    } catch (err) {
        console.error('Ошибка загрузки отзывов для фильма:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/reviews', isAuthenticated, async (req, res) => {
    try {
        const { movie_id, rating, comment } = req.body;
        const result = await dbRun(
            'INSERT INTO reviews (movie_id, user_id, rating, comment) VALUES (?, ?, ?, ?)',
            [movie_id, req.session.user.id, rating, comment]
        );
        res.json({ success: true, id: result.id });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

// ========== АВТОРИЗАЦИЯ ==========
app.post('/register', async (req, res) => {
    try {
        const { username, email, password } = req.body;
        
        const existingUser = await dbGet('SELECT * FROM users WHERE username = ? OR email = ?', [username, email]);
        if (existingUser) {
            return res.status(400).json({ error: 'Пользователь уже существует' });
        }
        
        const hashedPassword = await bcrypt.hash(password, 10);
        const result = await dbRun('INSERT INTO users (username, email, password) VALUES (?, ?, ?)', [username, email, hashedPassword]);
        
        const newUser = await dbGet('SELECT id, username, email, role, avatar_url, bio FROM users WHERE id = ?', [result.id]);
        req.session.user = newUser;
        res.json({ success: true, user: newUser });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const user = await dbGet('SELECT * FROM users WHERE username = ?', [username]);
        
        if (!user) {
            return res.status(401).json({ error: 'Неверные данные' });
        }
        
        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) {
            return res.status(401).json({ error: 'Неверные данные' });
        }
        
        const userData = {
            id: user.id,
            username: user.username,
            email: user.email,
            role: user.role || 'user',
            avatar_url: user.avatar_url,
            bio: user.bio
        };
        req.session.user = userData;
        res.json({ success: true, user: userData });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/logout', (req, res) => {
    req.session.destroy();
    res.json({ success: true });
});

app.get('/api/user', (req, res) => {
    if (req.session.user) {
        res.json({ user: req.session.user });
    } else {
        res.json({ user: null });
    }
});

// ========== ЛИЧНЫЙ КАБИНЕТ API ==========
app.get('/api/user/profile', isAuthenticated, async (req, res) => {
    try {
        const user = await dbGet('SELECT id, username, email, role, avatar_url, bio, created_at FROM users WHERE id = ?', [req.session.user.id]);
        res.json({ success: true, user });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/user/profile', isAuthenticated, async (req, res) => {
    try {
        const { username, email, bio } = req.body;
        const userId = req.session.user.id;
        
        if (username) {
            const existing = await dbGet('SELECT id FROM users WHERE username = ? AND id != ?', [username, userId]);
            if (existing) return res.status(400).json({ error: 'Имя пользователя уже занято' });
        }
        if (email) {
            const existing = await dbGet('SELECT id FROM users WHERE email = ? AND id != ?', [email, userId]);
            if (existing) return res.status(400).json({ error: 'Email уже используется' });
        }
        
        await dbRun('UPDATE users SET username = COALESCE(?, username), email = COALESCE(?, email), bio = ? WHERE id = ?', 
            [username, email, bio, userId]);
        
        const updatedUser = await dbGet('SELECT id, username, email, role, avatar_url, bio FROM users WHERE id = ?', [userId]);
        req.session.user = updatedUser;
        res.json({ success: true, user: updatedUser });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/user/avatar', isAuthenticated, async (req, res) => {
    try {
        const { avatar_url } = req.body;
        const userId = req.session.user.id;
        
        if (!avatar_url) {
            return res.status(400).json({ error: 'Ссылка на аватар не указана' });
        }
        
        await dbRun('UPDATE users SET avatar_url = ? WHERE id = ?', [avatar_url, userId]);
        
        const updatedUser = await dbGet('SELECT id, username, email, role, avatar_url, bio FROM users WHERE id = ?', [userId]);
        req.session.user = updatedUser;
        res.json({ success: true, user: updatedUser });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/user/password', isAuthenticated, async (req, res) => {
    try {
        const { current_password, new_password } = req.body;
        const user = await dbGet('SELECT password FROM users WHERE id = ?', [req.session.user.id]);
        
        const valid = await bcrypt.compare(current_password, user.password);
        if (!valid) return res.status(401).json({ error: 'Текущий пароль неверен' });
        
        const hashed = await bcrypt.hash(new_password, 10);
        await dbRun('UPDATE users SET password = ? WHERE id = ?', [hashed, req.session.user.id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========== API ДЛЯ ЗАЯВОК ==========
app.get('/api/requests', isAdmin, async (req, res) => {
    try {
        const { status } = req.query;
        let sql = `
            SELECT r.*, m.title as material_name, m.duration_minutes as material_price
            FROM requests r
            JOIN movies m ON r.material_id = m.id
        `;
        if (status && status !== 'all') {
            sql += ` WHERE r.status = '${status}'`;
        }
        sql += ` ORDER BY r.created_at DESC`;
        
        const requests = await dbAll(sql);
        res.json(requests);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/requests', async (req, res) => {
    try {
        const { phone, messenger, messenger_contact, material_id, volume, client_type, comment } = req.body;
        
        if (!phone || !messenger || !messenger_contact || !material_id || !volume || !client_type) {
            return res.status(400).json({ error: 'Заполните все обязательные поля' });
        }
        
        const result = await dbRun(
            `INSERT INTO requests (phone, messenger, messenger_contact, material_id, volume, client_type, comment, status) 
             VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
            [phone, messenger, messenger_contact, material_id, volume, client_type, comment || null]
        );
        
        res.json({ success: true, id: result.id, message: 'Заявка успешно отправлена!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/requests/:id/status', isAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        
        await dbRun(
            'UPDATE requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [status, id]
        );
        
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/requests/:id', isAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        await dbRun('DELETE FROM requests WHERE id = ?', [id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========== АДМИН API ==========
app.get('/api/admin/users', isAdmin, async (req, res) => {
    const users = await dbAll('SELECT id, username, email, role, avatar_url, bio, created_at FROM users');
    res.json(users);
});

app.put('/api/admin/users/:id/role', isAdmin, async (req, res) => {
    await dbRun('UPDATE users SET role = ? WHERE id = ?', [req.body.role, req.params.id]);
    res.json({ success: true });
});

app.delete('/api/admin/users/:id', isAdmin, async (req, res) => {
    if (req.session.user.id == req.params.id) return res.status(400).json({ error: 'Нельзя удалить себя' });
    await dbRun('DELETE FROM users WHERE id = ?', [req.params.id]);
    res.json({ success: true });
});

app.get('/api/admin/tickets', isAdmin, async (req, res) => {
    const tickets = await dbAll(`
        SELECT t.*, u.username, m.title, s.date, s.time
        FROM tickets t
        JOIN users u ON t.user_id = u.id
        JOIN sessions s ON t.session_id = s.id
        JOIN movies m ON s.movie_id = m.id
        ORDER BY t.purchase_date DESC
    `);
    res.json(tickets);
});

app.put('/api/admin/tickets/:id/status', isAdmin, async (req, res) => {
    await dbRun('UPDATE tickets SET status = ? WHERE id = ?', [req.body.status, req.params.id]);
    res.json({ success: true });
});

app.delete('/api/admin/tickets/:id', isAdmin, async (req, res) => {
    await dbRun('DELETE FROM tickets WHERE id = ?', [req.params.id]);
    res.json({ success: true });
});

app.delete('/api/admin/reviews/:id', isAdmin, async (req, res) => {
    await dbRun('DELETE FROM reviews WHERE id = ?', [req.params.id]);
    res.json({ success: true });
});

app.post('/api/movies', isAdmin, async (req, res) => {
    const { title, description, duration_minutes, release_year, poster_url, genre_id, rating } = req.body;
    const result = await dbRun(
        `INSERT INTO movies (title, description, duration_minutes, release_year, poster_url, genre_id, rating)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [title, description, duration_minutes, release_year, poster_url, genre_id, rating]
    );
    res.json({ success: true, id: result.id });
});

// ========== ЧАТ ==========
app.post('/api/chat', (req, res) => {
    const msg = req.body.message?.toLowerCase() || '';
    let reply = 'Я могу рассказать о ПГС, щебне, песке, глине. Уточните вопрос.';
    
    if (msg.includes('привет')) reply = 'Здравствуйте! Чем могу помочь?';
    else if (msg.includes('пгс')) reply = 'Песчано-гравийная смесь (ПГС) — от 850 ₽/м³. Идеально для дорожных работ.';
    else if (msg.includes('щебень')) reply = 'Щебень гранитный — от 1250 ₽/м³. Для бетона и фундаментов.';
    else if (msg.includes('песок')) reply = 'Песок строительный — от 650 ₽/м³. Мытый, без примесей.';
    else if (msg.includes('глина')) reply = 'Глина техническая — от 450 ₽/м³. Для строительства и керамики.';
    
    res.json({ reply });
});

// ========== ЗАПУСК ==========
app.listen(PORT, () => {
    console.log(`\n🚀 Сервер запущен на http://localhost:${PORT}`);
    console.log(`📋 Страница заявки: http://localhost:${PORT}/request`);
    console.log(`👑 Админ-панель: http://localhost:${PORT}/admin`);
    console.log(`📝 API отзывов: http://localhost:${PORT}/reviews`);
});