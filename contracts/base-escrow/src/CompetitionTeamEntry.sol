// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.26;

import "./OpenCompetitionBountyV2Beta3.sol";

/// @notice A single solver identity with immutable, publicly inspectable USDC allocations.
/// Each member can submit a team proof or authorize a relayer. Nobody can redirect a share.
contract CompetitionTeamEntry is IERC1271 {
    using SafeBountyToken for address;

    OpenCompetitionBountyV2Beta3 public immutable competition;
    address[] public members;
    mapping(address => uint256) public allocation;
    mapping(address => bool) public paid;
    mapping(bytes32 => bool) public authorizedEntry;
    address public keeperRecipient;

    event ShareCommitted(address indexed member, uint256 amount);
    event SharePaid(address indexed member, uint256 reward, uint256 keeperBonus);

    constructor(OpenCompetitionBountyV2Beta3 competition_, address[] memory recipients, uint256[] memory amounts) {
        require(recipients.length >= 2 && recipients.length == amounts.length, "invalid team");
        competition = competition_;
        uint256 total;
        for (uint256 i; i < recipients.length; ++i) {
            address member = recipients[i];
            require(
                member != address(0) && member != address(this) && allocation[member] == 0 && amounts[i] > 0,
                "invalid share"
            );
            members.push(member);
            allocation[member] = amounts[i];
            total += amounts[i];
            emit ShareCommitted(member, amounts[i]);
        }
        require(total == competition_.solverReward(), "shares must equal reward");
    }

    function memberCount() external view returns (uint256) {
        return members.length;
    }

    function submitProof(bytes calldata journal, bytes calldata proof) public {
        require(allocation[msg.sender] > 0, "team member only");
        competition.submitProof(journal, proof);
        // Direct first-proof settlement sends the keeper bonus to this wallet.
        // Best-score finalization and relayed proofs pay the external keeper directly.
        if (competition.winner() == address(this)) keeperRecipient = msg.sender;
    }

    /// Direct first-proven entries may submit and distribute in a single transaction.
    function submitProofAndPayAll(bytes calldata journal, bytes calldata proof) external {
        require(competition.winnerMode() == OpenCompetitionBountyV2Beta3.WinnerMode.FirstProven, "first proven only");
        submitProof(journal, proof);
        payAll();
    }

    /// Anyone may finalize a winning best-score team and distribute its reward together.
    function finalizeAndPayAll() external {
        require(competition.leader() == address(this), "team is not leading");
        competition.finalizeBestScore();
        competition.settlementToken().safeTransfer(msg.sender, competition.keeperReward());
        payAll();
    }

    function authorizeEntry(uint256 nonce, bytes32 journalHash, bytes32 proofHash, uint256 deadline) external {
        require(allocation[msg.sender] > 0, "team member only");
        bytes32 digest = competition.entryAuthorizationDigest(address(this), nonce, journalHash, proofHash, deadline);
        authorizedEntry[digest] = true;
    }

    function isValidSignature(bytes32 digest, bytes calldata) external view returns (bytes4) {
        return msg.sender == address(competition) && authorizedEntry[digest]
            ? IERC1271.isValidSignature.selector
            : bytes4(0xffffffff);
    }

    /// Anyone may deliver a member's payment, including when the member cannot pay gas.
    function pay(address member) public {
        require(competition.winner() == address(this), "team has not won");
        uint256 reward = allocation[member];
        require(reward != 0 && !paid[member], "no outstanding share");
        paid[member] = true;
        uint256 bonus = member == keeperRecipient ? competition.keeperReward() : 0;
        competition.settlementToken().safeTransfer(member, reward + bonus);
        emit SharePaid(member, reward, bonus);
    }

    function payAll() public {
        for (uint256 i; i < members.length; ++i) {
            if (!paid[members[i]]) pay(members[i]);
        }
    }
}
