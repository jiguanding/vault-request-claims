// SPDX-License-Identifier: CC0-1.0
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ClaimById} from "../../src/ClaimById.sol";
import {IDepositClaimById, IRedeemClaimById} from "../../src/IRequestClaims.sol";

// Local test doubles only. No external assets. All setup controls are deliberately public.
// Set up the state just before a claim instead of implementing an issuance or epoch engine.
contract TestToken is ERC20 {
    address immutable vault;
    constructor(string memory symbol_) ERC20(symbol_, symbol_) {
        vault = msg.sender;
    }
    function issue(address to, uint256 n) external {
        require(msg.sender == vault);
        _mint(to, n);
    }
    function retire(uint256 n) external {
        require(msg.sender == vault);
        _burn(vault, n);
    }
}

abstract contract Fixture {
    TestToken public immutable asset = new TestToken("TEST-A");
    TestToken public immutable share = new TestToken("TEST-S");
    uint8 public immutable directions;
    bool public paused;

    struct Terms {
        uint256 num;
        uint256 den;
    }
    mapping(bool => mapping(uint256 => Terms)) public terms;
    mapping(address => mapping(address => bool)) internal operators;
    mapping(bool => mapping(uint256 => mapping(address => uint256))) internal pending;

    constructor(uint8 mask) {
        require(mask > 0 && mask <= 3);
        directions = mask;
    }

    // Stand-ins for a conforming host's discovery responses. No claim of base compliance.
    function supportsInterface(bytes4 x) external view returns (bool) {
        if (x == 0x01ffc9a7 || x == 0xe3bc4e65 || x == 0x2f0a18c5) return true;
        if (x == 0xce3bbe50 || x == type(IDepositClaimById).interfaceId) return (directions & 1) != 0;
        if (x == 0x620ee8e4 || x == type(IRedeemClaimById).interfaceId) return (directions & 2) != 0;
        return false;
    }

    event OperatorSet(address indexed controller, address indexed operator, bool approved);
    function setOperator(address who, bool value) external returns (bool) {
        operators[msg.sender][who] = value;
        emit OperatorSet(msg.sender, who, value);
        return true;
    }
    function pause(bool value) external {
        paused = value;
    }

    function seed(
        bool dep,
        uint256 id,
        address c,
        uint256 ready,
        uint256 waiting,
        uint256 num,
        uint256 den
    ) external {
        require(id != 0 && c != address(0) && den != 0);
        Terms storage t = terms[dep][id];
        if (t.den == 0) {
            t.num = num;
            t.den = den;
        }
        require(t.num == num && t.den == den);
        pending[dep][id][c] += waiting;
        _credit(dep, id, c, ready);
        uint256 total = ready + waiting;
        if (dep) {
            asset.issue(address(this), total);
        } else {
            share.issue(address(this), total);
            asset.issue(address(this), Math.mulDiv(total, num, den));
        }
    }

    // Used with just one controller in a round. The tests provide the settlement schedule.
    function release(bool dep, uint256 id, address c, uint256 n) external {
        pending[dep][id][c] -= n;
        _credit(dep, id, c, n);
    }
    // Two-controller fixture only. Release an exact fraction of each pending balance together.
    function releasePair(bool dep, uint256 id, address[2] calldata holders, uint256 divisor) external {
        require(holders[0] != holders[1] && divisor > 0);
        for (uint256 i; i < 2; ++i) {
            address c = holders[i];
            uint256 rest = pending[dep][id][c];
            require(rest > 0 && rest % divisor == 0);
            uint256 amount = rest / divisor;
            pending[dep][id][c] = rest - amount;
            _credit(dep, id, c, amount);
        }
    }
    function pendingDepositRequest(uint256 id, address c) external view returns (uint256) {
        return pending[true][id][c];
    }
    function pendingRedeemRequest(uint256 id, address c) external view returns (uint256) {
        return pending[false][id][c];
    }
    function claimableDepositRequest(uint256 id, address c) external view returns (uint256) {
        return _read(true, id, c);
    }
    function claimableRedeemRequest(uint256 id, address c) external view returns (uint256) {
        return _read(false, id, c);
    }
    function _credit(bool dep, uint256 id, address c, uint256 n) internal virtual;
    function _read(bool dep, uint256 id, address c) internal view virtual returns (uint256);

    function _deliver(bool dep, uint256 id, address to, uint256 n) internal returns (uint256 out) {
        Terms memory t = terms[dep][id];
        out = Math.mulDiv(n, t.num, t.den);
        if (dep) {
            share.issue(to, out);
        } else {
            share.retire(n);
            require(asset.transfer(to, out));
        }
    }
}

// A mutable balance with partial claims. Generic calls use an explicitly selected default.
contract PlainBalanceVault is ClaimById, Fixture {
    mapping(bool => mapping(uint256 => mapping(address => uint256))) private ready;
    mapping(bool => mapping(address => uint256)) public head;
    constructor(uint8 mask) Fixture(mask) {}
    function isOperator(address c, address a) public view override returns (bool) {
        return operators[c][a];
    }
    function _credit(bool dep, uint256 id, address c, uint256 n) internal override {
        ready[dep][id][c] += n;
        if (head[dep][c] == 0) head[dep][c] = id;
    }
    function _read(bool dep, uint256 id, address c) internal view override returns (uint256) {
        return ready[dep][id][c];
    }
    function _available(bool dep, uint256 id, address c) internal view override returns (uint256) {
        return ready[dep][id][c];
    }
    function _settle(
        bool dep,
        uint256 id,
        uint256 n,
        address to,
        address c
    ) internal override returns (uint256) {
        require(!paused && (directions & (dep ? 1 : 2)) != 0);
        ready[dep][id][c] -= n;
        return _deliver(dep, id, to, n);
    }
    function deposit(uint256 n, address to, address c) external returns (uint256 out) {
        require(msg.sender == c || isOperator(c, msg.sender));
        out = _settle(true, head[true][c], n, to, c);
        emit Deposit(c, to, n, out);
    }
    function redeem(uint256 n, address to, address c) external returns (uint256 out) {
        require(msg.sender == c || isOperator(c, msg.sender));
        out = _settle(false, head[false][c], n, to, c);
        emit Withdraw(msg.sender, to, c, out, n);
    }
}

// Same selection, authorization and accounting. Only the receipt differs.
contract BalanceVault is PlainBalanceVault {
    event ClaimRequestId(uint256 indexed requestId);
    constructor(uint8 mask) PlainBalanceVault(mask) {}
    function _afterSettlement(uint256 requestId) internal override {
        emit ClaimRequestId(requestId);
    }
}

// Separate claim implementation. Derive availability from cumulative allocation and consumption.
// Each successful claim consumes the entire current allocation remaining on one key.
contract CursorVault is Fixture, IDepositClaimById, IRedeemClaimById {
    event ClaimRequestId(uint256 indexed requestId);
    struct Position {
        uint256 allocated;
        uint256 consumed;
    }
    mapping(address => mapping(uint256 => mapping(bool => Position))) private positions;
    event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares);
    event Withdraw(
        address indexed sender,
        address indexed receiver,
        address indexed owner,
        uint256 assets,
        uint256 shares
    );
    constructor(uint8 mask) Fixture(mask) {}
    function isOperator(address c, address a) public view returns (bool) {
        return operators[c][a];
    }
    function _credit(bool dep, uint256 id, address c, uint256 n) internal override {
        positions[c][id][dep].allocated += n;
    }
    function _read(bool dep, uint256 id, address c) internal view override returns (uint256) {
        Position storage p = positions[c][id][dep];
        return p.allocated - p.consumed;
    }
    function _take(bool dep, uint256 id, uint256 n, address to, address c) private returns (uint256 out) {
        require((directions & (dep ? 1 : 2)) != 0 && !paused);
        require(msg.sender == c || operators[c][msg.sender]);
        require(c != address(0) && to != address(0) && id > 0 && n > 0);
        Position storage p = positions[c][id][dep];
        require(p.allocated - p.consumed == n);
        p.consumed = p.allocated;
        out = _deliver(dep, id, to, n);
        require(out > 0);
    }
    function claimDeposit(
        uint256 id,
        uint256 n,
        address to,
        address c
    ) external override returns (uint256 out) {
        out = _take(true, id, n, to, c);
        emit Deposit(c, to, n, out);
        emit ClaimRequestId(id);
    }
    function claimRedeem(
        uint256 id,
        uint256 n,
        address to,
        address c
    ) external override returns (uint256 out) {
        out = _take(false, id, n, to, c);
        emit Withdraw(msg.sender, to, c, out, n);
        emit ClaimRequestId(id);
    }
}
