//! Places des bouts de lien sur un côté de boîte (REQ-242, DEC-185) : des écarts au milieu du côté, à 16 px au
//! moins les uns des autres et des coins, les plus proches des places préférées sans changer leur ordre.

use super::jdiag_controle::{Point, MARGE_BOITE};

/// Distance entre deux bouts, et entre un bout et un coin.
const PAS: f64 = MARGE_BOITE;

/// Un bout sur le côté : sa place préférée, ou sa place s'il ne bouge pas (lien hors de la sélection).
pub(crate) struct Bout {
    pub(crate) prefere: f64,
    pub(crate) fixe: Option<f64>,
}

/// Jusqu'où un bout peut s'écarter du milieu d'un côté de `longueur` px sans approcher un coin à moins de 16 px.
pub(crate) fn limite(longueur: f64) -> f64 {
    (longueur / 2.0 - PAS).max(0.0)
}

fn demi_px(v: f64) -> f64 {
    (v * 2.0).round() / 2.0
}

/// Les écarts des `bouts` d'un côté de `longueur` px, donnés dans l'ordre où ils doivent s'y suivre : ceux qui
/// bougent prennent place entre les bouts fixes.
pub(crate) fn places(longueur: f64, bouts: &[Bout]) -> Vec<f64> {
    let lim = limite(longueur);
    let mut fixes: Vec<f64> = bouts.iter().filter_map(|b| b.fixe).collect();
    fixes.sort_by(f64::total_cmp);
    let mut r: Vec<f64> = bouts.iter().map(|b| b.fixe.unwrap_or(0.0)).collect();
    let mut groupes: Vec<Vec<usize>> = vec![Vec::new(); fixes.len() + 1];
    let mut avant = 0;
    for (i, b) in bouts.iter().enumerate() {
        match b.fixe {
            Some(_) => avant += 1,
            None => groupes[avant].push(i),
        }
    }
    for (g, groupe) in groupes.iter().enumerate() {
        let bas = g
            .checked_sub(1)
            .map_or(-lim, |i| (fixes[i] + PAS).max(-lim));
        let haut = fixes.get(g).map_or(lim, |f| (f - PAS).min(lim));
        let preferes: Vec<f64> = groupe.iter().map(|i| bouts[*i].prefere).collect();
        for (i, place) in groupe.iter().zip(ranger(&preferes, bas, haut)) {
            r[*i] = place;
        }
    }
    r
}

/// Les places entre `bas` et `haut` les plus proches (moindres carrés) des `preferes`, croissantes et à `PAS` au
/// moins les unes des autres. S'il n'y a pas la place, des bouts voisins partagent un point.
fn ranger(preferes: &[f64], bas: f64, haut: f64) -> Vec<f64> {
    let n = preferes.len();
    if n == 0 {
        return Vec::new();
    }
    if (n - 1) as f64 * PAS > haut - bas {
        let libres = ((haut - bas) / PAS).floor().max(0.0) as usize + 1;
        return (0..n)
            .map(|i| match libres {
                1 => demi_px((bas + haut) / 2.0),
                m => demi_px(bas + (i * m / n) as f64 * (haut - bas) / (m - 1) as f64),
            })
            .collect();
    }
    // Sans les `PAS`, les places sont seulement croissantes : des voisins en désordre prennent leur moyenne.
    let mut blocs: Vec<(f64, usize)> = Vec::new(); // somme, nombre
    for (i, p) in preferes.iter().enumerate() {
        let mut bloc = (p - i as f64 * PAS, 1);
        while let Some(&(somme, nb)) = blocs.last() {
            if somme / (nb as f64) < bloc.0 / bloc.1 as f64 {
                break;
            }
            blocs.pop();
            bloc = (bloc.0 + somme, bloc.1 + nb);
        }
        blocs.push(bloc);
    }
    let fin = haut - (n - 1) as f64 * PAS;
    blocs
        .iter()
        .flat_map(|&(somme, nb)| std::iter::repeat_n(somme / nb as f64, nb))
        .enumerate()
        .map(|(i, v)| demi_px(v).max(bas).min(fin) + i as f64 * PAS)
        .collect()
}

/// Un bout passe de la coordonnée `avant` à `apres` (x si `en_x`, sinon y) : les points de passage alignés sur lui,
/// depuis son côté du tracé, le suivent pour que le tracé reste à angles droits. S'ils le sont tous, ils partent.
pub(crate) fn suivre(
    points: &mut Vec<Point>,
    en_x: bool,
    avant: f64,
    apres: f64,
    depuis_la_fin: bool,
) {
    let aligne = |p: &Point| (if en_x { p.0 } else { p.1 } - avant).abs() < 0.01;
    if points.iter().all(aligne) {
        points.clear();
        return;
    }
    let deplacer = |p: &mut Point| {
        if en_x {
            p.0 = apres;
        } else {
            p.1 = apres;
        }
    };
    if depuis_la_fin {
        points
            .iter_mut()
            .rev()
            .take_while(|p| aligne(p))
            .for_each(deplacer);
    } else {
        points
            .iter_mut()
            .take_while(|p| aligne(p))
            .for_each(deplacer);
    }
}

#[cfg(test)]
mod tests {
    #![allow(non_snake_case)]
    use super::*;

    fn libres(longueur: f64, preferes: &[f64]) -> Vec<f64> {
        let bouts: Vec<Bout> = preferes
            .iter()
            .map(|p| Bout {
                prefere: *p,
                fixe: None,
            })
            .collect();
        places(longueur, &bouts)
    }

    #[test]
    fn REQ242_AC23_places_preferees_espacees_de_16_px_et_loin_des_coins() {
        assert_eq!(libres(400.0, &[-160.0, 0.0, 160.0]), [-160.0, 0.0, 160.0]);
        assert_eq!(libres(80.0, &[0.0, 0.0]), [-8.0, 8.0]);
        assert_eq!(libres(80.0, &[24.0, 24.0]), [8.0, 24.0]);
        // Côté plein (80 px : quatre places) : deux des cinq bouts partagent un point, dans l'ordre.
        assert_eq!(libres(80.0, &[0.0; 5]), [-24.0, -24.0, -8.0, 8.0, 24.0]);
        assert_eq!(libres(20.0, &[0.0, 0.0]), [0.0, 0.0]);
    }

    #[test]
    fn REQ242_AC23_les_bouts_fixes_ne_bougent_pas() {
        let b = |prefere, fixe| Bout { prefere, fixe };
        let bouts = [b(0.0, None), b(0.0, Some(0.0)), b(0.0, None)];
        assert_eq!(places(80.0, &bouts), [-16.0, 0.0, 16.0]);
    }

    #[test]
    fn REQ242_AC23_les_points_alignes_suivent_le_bout() {
        let mut p = vec![(20.0, 40.0), (100.0, 40.0), (100.0, 90.0)];
        suivre(&mut p, false, 40.0, 30.0, false);
        assert_eq!(p, [(20.0, 30.0), (100.0, 30.0), (100.0, 90.0)]);
        suivre(&mut p, true, 100.0, 108.0, true);
        assert_eq!(p, [(20.0, 30.0), (108.0, 30.0), (108.0, 90.0)]);
        let mut droit = vec![(20.0, 40.0), (100.0, 40.0)];
        suivre(&mut droit, false, 40.0, 30.0, false);
        assert!(droit.is_empty());
    }
}
