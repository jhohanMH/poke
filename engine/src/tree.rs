//! Árbol de apuestas de una calle, con las mismas reglas que `src/strategy/betting.ts`.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Kind {
    Fold,
    Check,
    Call,
    Bet,
    Raise,
}

#[derive(Clone, Copy, Debug)]
pub struct Action {
    pub kind: Kind,
    /// Total que lleva puesto el jugador en esta calle después de actuar.
    pub to: f64,
    pub all_in: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Menu {
    /// Apuestas, en fracción del bote.
    pub bets: Vec<f64>,
    /// Apuestas de quien actúa primero contra quien llevaba la iniciativa. `None` usa `bets`.
    pub donks: Option<Vec<f64>>,
    /// Subidas, en fracción del bote que quedaría al pagar.
    pub raises: Vec<f64>,
    pub max_raises: u32,
    /// El all-in entra en el menú si lo que queda detrás no supera estos botes.
    pub shove: f64,
}

#[derive(Clone, Debug)]
pub enum Node {
    Decision { player: usize, invested: [f64; 2], actions: Vec<Action>, next: Vec<usize> },
    Fold { loser: usize, invested: [f64; 2] },
    /// Los dos han puesto lo mismo. `last` es quien apostó o subió por última vez, si alguien lo hizo.
    Close { put: f64, last: Option<usize> },
}

/// Nodos en preorden: los hijos van siempre después del padre.
#[derive(Clone, Debug)]
pub struct Street {
    pub nodes: Vec<Node>,
}

/// Tras apostar, menos de esta fracción del bote detrás equivale a estar all-in.
const CRUMBS: f64 = 0.2;

#[derive(Clone, Copy)]
pub struct Stakes {
    pub pot: f64,
    pub stack: f64,
    /// Quien apostó por última vez en la calle anterior.
    pub initiative: Option<usize>,
}

fn legal(s: Stakes, invested: [f64; 2], player: usize, raises: u32, menu: &Menu) -> Vec<Action> {
    let (mine, his) = (invested[player], invested[1 - player]);
    let facing = his - mine;
    let now = s.pot + mine + his;
    let mut out: Vec<Action> = vec![];
    let add = |out: &mut Vec<Action>, kind: Kind, wanted: f64| {
        let least = if facing > 0.0 { his + facing } else { 0.0 };
        let mut to = wanted.max(least);
        if s.stack - to < CRUMBS * (s.pot + 2.0 * to) {
            to = s.stack;
        }
        if to <= his || out.iter().any(|m| m.kind == kind && (m.to - to).abs() < 0.04 * to) {
            return;
        }
        out.push(Action { kind, to, all_in: to >= s.stack });
    };
    if facing <= 0.0 {
        out.push(Action { kind: Kind::Check, to: mine, all_in: false });
        let lead = player == 0 && his == 0.0 && s.initiative == Some(1);
        let sizes = if lead { menu.donks.as_ref().unwrap_or(&menu.bets) } else { &menu.bets };
        for f in sizes {
            add(&mut out, Kind::Bet, mine + f * now);
        }
        if !sizes.is_empty() && s.stack - mine <= menu.shove * now {
            add(&mut out, Kind::Bet, s.stack);
        }
    } else {
        out.push(Action { kind: Kind::Fold, to: mine, all_in: false });
        out.push(Action { kind: Kind::Call, to: his.min(s.stack), all_in: his >= s.stack });
        if his < s.stack && raises < menu.max_raises {
            for f in &menu.raises {
                add(&mut out, Kind::Raise, his + f * (now + facing));
            }
            if s.stack - his <= menu.shove * (now + facing) {
                add(&mut out, Kind::Raise, s.stack);
            }
        }
    }
    out.sort_by(|x, y| x.to.partial_cmp(&y.to).unwrap());
    out
}

struct Builder<'a> {
    stakes: Stakes,
    menus: &'a [Menu; 2],
    observed: &'a [Action],
    focus: Option<&'a Menu>,
    nodes: Vec<Node>,
}

impl Builder<'_> {
    fn go(&mut self, player: usize, invested: [f64; 2], raises: u32, last: Option<usize>, step: Option<usize>) -> Result<usize, String> {
        let s = self.stakes;
        let here = match (step, self.focus) {
            (Some(k), Some(f)) if k == self.observed.len() => f,
            _ => &self.menus[player],
        };
        let mut actions = legal(s, invested, player, raises, here);
        let mut matched = None;
        if let Some(seen) = step.and_then(|k| self.observed.get(k)) {
            let simple = matches!(seen.kind, Kind::Fold | Kind::Check | Kind::Call);
            matched = actions.iter().position(|a| simple && a.kind == seen.kind);
            if matched.is_none() {
                let open = actions.iter().any(|a| a.kind == Kind::Check);
                let his = invested[1 - player];
                if seen.kind != (if open { Kind::Bet } else { Kind::Raise }) || seen.to <= his || his >= s.stack {
                    return Err(format!("La línea no es posible: {:?}", seen.kind));
                }
                // Un tamaño observado sustituye al más parecido del menú: mismo árbol, importe real.
                let to = seen.to.min(s.stack);
                let real = Action { kind: seen.kind, to, all_in: to >= s.stack };
                match actions.iter().position(|a| a.kind == seen.kind && (a.to - to).abs() <= 0.15 * to) {
                    Some(k) => actions[k] = real,
                    None => actions.push(real),
                }
                actions.sort_by(|x, y| x.to.partial_cmp(&y.to).unwrap());
                matched = actions.iter().position(|a| a.kind == seen.kind && a.to == to);
            }
        }
        let me = self.nodes.len();
        self.nodes.push(Node::Decision { player, invested, actions: actions.clone(), next: vec![] });
        let mut next = vec![];
        for (k, a) in actions.iter().enumerate() {
            let after = if matched == Some(k) { step.map(|x| x + 1) } else { None };
            let mut put = invested;
            put[player] = a.to;
            let leaf = |b: &mut Self, n: Node| {
                b.nodes.push(n);
                b.nodes.len() - 1
            };
            next.push(match a.kind {
                Kind::Fold => leaf(self, Node::Fold { loser: player, invested }),
                Kind::Call => leaf(self, Node::Close { put: a.to, last }),
                Kind::Check if player == 1 => leaf(self, Node::Close { put: a.to, last }),
                Kind::Check => self.go(1, put, raises, last, after)?,
                _ => self.go(1 - player, put, raises + (a.kind == Kind::Raise) as u32, Some(player), after)?,
            });
        }
        if let Node::Decision { next: n, .. } = &mut self.nodes[me] {
            *n = next;
        }
        Ok(me)
    }
}

impl Street {
    pub fn new(stakes: Stakes, menus: &[Menu; 2], observed: &[Action], focus: Option<&Menu>) -> Result<Street, String> {
        let mut b = Builder { stakes, menus, observed, focus, nodes: vec![] };
        b.go(0, [0.0; 2], 0, None, Some(0))?;
        Ok(Street { nodes: b.nodes })
    }

    /// Dos calles con la misma forma solo se distinguen en los importes.
    pub fn shape(&self) -> String {
        self.nodes
            .iter()
            .map(|n| match n {
                Node::Decision { player, next, .. } => format!("{player}{}", next.len()),
                Node::Fold { loser, .. } => format!("f{loser}"),
                Node::Close { .. } => "c".into(),
            })
            .collect()
    }
}
